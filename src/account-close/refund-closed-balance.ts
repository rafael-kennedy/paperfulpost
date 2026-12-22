// One mode's positive available back to card, for a closing or closed
// account, newest refundable top-up first (close_refund_next decides the
// next step in the database, under the balance lock). Each refund is
// chosen and stored as pending before Stripe is called, and sent under
// close:<top-up>:<cents already refunded>, so a rerun after a crash sends
// the same refund and Stripe answers with the first one. Stripe's answer
// is then recorded: accepted as refund_to_card (and the fee as
// refund_fee) keyed by Stripe's refund ID; refused at once (a 4xx no retry
// changes) as refund_owed, which in live mode alerts the operator, who
// repays it by hand from the staff admin's list. A 408, 409, 429, 5xx or
// network failure throws, and the queue retries the task.
import { sql } from 'drizzle-orm';
import { z } from 'zod';
import { MODES, type Mode } from '@/accounts/accounts-shared';
import { recordBalanceLow } from '@/billing/billing-contract';
import { queryRows, runInTransaction, type AppDatabase, type AppTransaction } from '@/database/database-contract';
import { createAppError } from '@/errors/app-error';
import type { EventDeps } from '@/events/events-contract';
import type { AlertIDs } from '@/ops-alerts/ops-alerts-contract';
import { ALERT_CLOSE_REFUND_OWED, type AlertCode } from '@/ops-alerts/ops-alerts-shared';
import type { PaymentProvider, PaymentsConfig } from '@/payments/payments-contract';
import { enqueueOutboxRows, type WebhookQueue } from '@/webhooks/webhooks-contract';

export type CloseTaskDeps = EventDeps & {
  // As pfp_provider.
  readonly providerDatabase: AppDatabase;
  readonly payments: PaymentsConfig;
  readonly queue: WebhookQueue;
  readonly alertOperator: (code: AlertCode, ids: AlertIDs) => Promise<unknown>;
};

type Owner = { readonly accountID: string; readonly mode: Mode };

// A guard against a loop that never ends: each step moves money or a
// top-up's state, so this many steps for one mode is a bug.
const MAX_STEPS = 1000;

const nextSchema = z.discriminatedUnion('outcome', [
  z.object({ outcome: z.literal('done') }),
  z.object({ outcome: z.literal('owed'), amount_cents: z.number().int() }),
  z.object({ outcome: z.literal('candidate'), top_up_id: z.string(), payment_intent_id: z.string(), fee_due: z.boolean() }),
  z.object({ outcome: z.literal('pending'), top_up_id: z.string(), payment_intent_id: z.string(), amount_cents: z.number().int().positive(), idempotency_key: z.string() }),
]);
type NextStep = z.infer<typeof nextSchema>;
type PendingRefund = Extract<NextStep, { outcome: 'pending' }>;

const acceptedSchema = z.object({ mode: z.enum(MODES), available_before: z.number().int(), available_after: z.number().int() });

async function runAsProvider<T>(deps: CloseTaskDeps, work: (tx: AppTransaction) => Promise<T>): Promise<T> {
  return runInTransaction(deps.providerDatabase, { role: 'pfp_provider', apiKeyHMAC: null, clockOverride: deps.clock.override() }, work);
}

function readProvider(deps: CloseTaskDeps, mode: Mode): PaymentProvider {
  const provider = deps.payments.providers[mode];
  if (provider === null) throw createAppError('ERR_CONFIG_INVALID');
  return provider;
}

async function alertOwed(deps: CloseTaskDeps, owner: Owner): Promise<void> {
  if (owner.mode === 'live') await deps.alertOperator(ALERT_CLOSE_REFUND_OWED, { account: owner.accountID });
}

async function chooseRefund(deps: CloseTaskDeps, owner: Owner, candidate: Extract<NextStep, { outcome: 'candidate' }>): Promise<void> {
  const feeCents = candidate.fee_due ? await readProvider(deps, owner.mode).readPaymentFee(candidate.payment_intent_id) : 0;
  await runAsProvider(deps, async (tx) => tx.execute(sql`select close_refund_choose(${owner.accountID}, ${owner.mode}, ${candidate.top_up_id}, ${feeCents})`));
}

async function sendRefund(deps: CloseTaskDeps, owner: Owner, pending: PendingRefund): Promise<void> {
  const outcome = await readProvider(deps, owner.mode).createRefund({
    topUpID: pending.top_up_id, paymentIntentID: pending.payment_intent_id, amountCents: pending.amount_cents, idempotencyKey: pending.idempotency_key,
  });
  if (outcome.kind === 'refused') {
    await runAsProvider(deps, async (tx) => tx.execute(sql`select close_refund_refused(${owner.accountID}, ${pending.top_up_id}, ${outcome.httpStatus})`));
    await alertOwed(deps, owner);
    return;
  }
  const lowEvent = await runAsProvider(deps, async (tx) => {
    const [row] = await queryRows(tx, sql`select * from close_refund_accepted(${owner.accountID}, ${pending.top_up_id}, ${outcome.refundID})`);
    const recorded = acceptedSchema.parse(row);
    return recordBalanceLow(tx, deps, {
      accountID: owner.accountID, mode: recorded.mode, outcome: { availableBefore: recorded.available_before, availableAfter: recorded.available_after },
    });
  });
  if (lowEvent !== null) await enqueueOutboxRows(deps.queue, [lowEvent.outboxID]);
}

// One step; false once nothing positive is left in this mode.
async function runRefundStep(deps: CloseTaskDeps, owner: Owner): Promise<boolean> {
  const step = await runAsProvider(deps, async (tx) => {
    const [row] = await queryRows(tx, sql`select * from close_refund_next(${owner.accountID}, ${owner.mode})`);
    return nextSchema.parse(row);
  });
  switch (step.outcome) {
    case 'done':
      return false;
    case 'owed':
      await alertOwed(deps, owner);
      return true;
    case 'candidate':
      await chooseRefund(deps, owner, step);
      return true;
    case 'pending':
      await sendRefund(deps, owner, step);
      return true;
  }
}

export async function refundClosedBalance(deps: CloseTaskDeps, owner: Owner): Promise<void> {
  for (let count = 0; count < MAX_STEPS; count += 1) {
    if (!(await runRefundStep(deps, owner))) return;
  }
  throw createAppError('ERR_INTERNAL');
}
