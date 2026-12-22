// The close_account task, as pfp_provider from the pfp-tasks queue. Every
// step is safe to run again after a crash or a redelivery:
// 1. While closing: cancel each request still waiting on its signer or on
//    the account (canceled / account_closed). Requests in flight are not
//    waited for; money their lines give back later reaches the closed
//    account, and ledger_append writes a new close_account task for it.
// 2. Each mode's positive available goes back to card, newest refundable
//    top-up first (refund-closed-balance.ts).
// 3. While closing: closed, with the deadline markers for the data the
//    deadlines Worker deletes now, 30 days on and 7 years on.
// On an account already closed, only step 2 runs.
import { sql } from 'drizzle-orm';
import { z } from 'zod';
import { MODES } from '@/accounts/accounts-shared';
import { refundClosedBalance, type CloseTaskDeps } from '@/account-close/refund-closed-balance';
import { createAppError } from '@/errors/app-error';
import { DAY } from '@/clock/clock-contract';
import { queryRows, runInTransaction, type AppTransaction } from '@/database/database-contract';
import { putDeadlineMarker } from '@/deadlines/deadlines-contract';
import { transitionSignatureRequest } from '@/requests/requests-contract';
import { enqueueOutboxRows } from '@/webhooks/webhooks-contract';

const USER_DATA_DAYS = 30;
const LEDGER_YEARS = 7;
// A guard against a loop that never ends: far more requests than an
// account can have open at once is a bug.
const MAX_CANCELS = 10_000;

const stateSchema = z.object({ state: z.enum(['closing', 'closed']) });
const nextSchema = z.object({ id: z.string().nullable() });
const closedSchema = z.object({ closed_at: z.coerce.date().nullable() });

async function runAsProvider<T>(deps: CloseTaskDeps, work: (tx: AppTransaction) => Promise<T>): Promise<T> {
  return runInTransaction(deps.providerDatabase, { role: 'pfp_provider', apiKeyHMAC: null, clockOverride: deps.clock.override() }, work);
}

// One request per transaction; the outbox rows of the canceled events go
// to the webhooks queue after each commit.
async function cancelOpenRequests(deps: CloseTaskDeps, accountID: string): Promise<void> {
  for (let count = 0; count < MAX_CANCELS; count += 1) {
    const outboxIDs = await runAsProvider(deps, async (tx) => {
      const [row] = await queryRows(tx, sql`select close_cancelable_next(${accountID}) as id`);
      const requestID = nextSchema.parse(row).id;
      if (requestID === null) return null;
      const recorded = await transitionSignatureRequest(tx, deps, { requestID, status: 'canceled', statusDetail: 'account_closed', outcome: null, source: 'close' });
      return [recorded.outboxID];
    });
    if (outboxIDs === null) return;
    await enqueueOutboxRows(deps.queue, outboxIDs);
  }
  throw createAppError('ERR_INTERNAL');
}

// Markers before the commit, as every writer puts them: a failed put rolls
// the close back, and the task runs again.
async function finishClose(deps: CloseTaskDeps, accountID: string): Promise<void> {
  await runAsProvider(deps, async (tx) => {
    const [row] = await queryRows(tx, sql`select close_account_finish(${accountID}) as closed_at`);
    const closedAt = closedSchema.parse(row).closed_at;
    if (closedAt === null) return;
    const now = deps.clock.now();
    const sevenYears = new Date(closedAt);
    sevenYears.setUTCFullYear(sevenYears.getUTCFullYear() + LEDGER_YEARS);
    await putDeadlineMarker(deps.deadlines, { dueAt: closedAt, granularity: 'hour' }, now);
    await putDeadlineMarker(deps.deadlines, { dueAt: new Date(closedAt.getTime() + USER_DATA_DAYS * DAY), granularity: 'hour' }, now);
    await putDeadlineMarker(deps.deadlines, { dueAt: sevenYears, granularity: 'day' }, now);
  });
}

export async function runCloseAccountTask(deps: CloseTaskDeps, task: { readonly taskID: string; readonly accountID: string }): Promise<void> {
  const { accountID } = task;
  const state = await runAsProvider(deps, async (tx) => {
    await tx.execute(sql`select task_mark_dispatched(${task.taskID}::uuid)`);
    const [row] = await queryRows(tx, sql`select close_account_state(${accountID}) as state`);
    return stateSchema.parse(row).state;
  });
  if (state === 'closing') await cancelOpenRequests(deps, accountID);
  for (const mode of MODES) await refundClosedBalance(deps, { accountID, mode });
  if (state === 'closing') await finishClose(deps, accountID);
}
