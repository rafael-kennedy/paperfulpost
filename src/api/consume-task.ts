// The pfp-tasks queue's consumer and sweep, run by the API Worker as
// pfp_provider: letters to Lob, and account close. A task that throws is retried by the queue (max_retries
// 10 in workers/api/wrangler.jsonc) on a schedule that spreads the
// retries inside Lob's 24-hour idempotency window, then moves to the dead
// letter queue pfp-tasks-dlq, which nothing consumes: its messages wait
// there for the runbook's re-drive.
import { runCloseAccountTask } from '@/account-close/run-close-account-task';
import type { CloseTaskDeps } from '@/account-close/refund-closed-balance';
import { runInTransaction } from '@/database/database-contract';
import { readOutboxMarker, SWEEP_WINDOW_MS } from '@/events/events-contract';
import { logDebugCause, logEvent } from '@/logging/logging-contract';
import { runSendLetterTask, type SendLetterDeps } from '@/mail/send-letter-task';
import { ALERT_CLOSE_DEAD_LETTER, ALERT_LETTER_DEAD_LETTER } from '@/ops-alerts/ops-alerts-shared';
import { enqueueTasks, readPendingTasks, taskMessageSchema, type TaskMessage, type TaskQueue } from '@/tasks/tasks-contract';

export const TASK_MAX_RETRIES = 10;

// Seconds before retry n (1-based): about 17 hours in all.
const RETRY_DELAYS_SECONDS = [60, 120, 300, 600, 1800, 3600, 7200, 10_800, 14_400, 21_600] as const;
const LAST_DELAY_SECONDS = 21_600;
// Rows the sweep resends in one pass.
const SWEEP_LIMIT = 100;

export type TaskDeps = SendLetterDeps & CloseTaskDeps & { readonly tasks: TaskQueue };

// The delay before the retry that follows delivery attempt n (1-based).
export function readTaskRetryDelaySeconds(attempts: number): number {
  return RETRY_DELAYS_SECONDS[attempts - 1] ?? LAST_DELAY_SECONDS;
}

async function runTask(deps: TaskDeps, task: TaskMessage): Promise<void> {
  switch (task.task) {
    case 'send_letter':
      return runSendLetterTask(deps, task);
    case 'close_account':
      return runCloseAccountTask(deps, task);
  }
}

// The last attempt of a task alerts the operator before the message goes
// to the dead letter queue. Re-driving it from pfp-tasks-dlq is safe: a
// letter is looked up at Lob before a second post, and a close resumes
// from its database state, its pending refund sent under the same key.
async function alertDeadLetter(deps: TaskDeps, task: TaskMessage): Promise<void> {
  switch (task.task) {
    case 'send_letter':
      await deps.alertOperator(ALERT_LETTER_DEAD_LETTER, { request: task.requestID });
      return;
    case 'close_account':
      await deps.alertOperator(ALERT_CLOSE_DEAD_LETTER, { account: task.accountID });
  }
}

// One delivery of a message, attempt counting from 1. Throws to have the
// queue retry it. A body that is not a task can never succeed and is
// dropped. On the last attempt the operator is alerted: a letter's request
// stays at printing, unrefunded, since whether Lob has the letter is
// unknown; an account stays closing (or its late money unrefunded).
export async function consumeTask(deps: TaskDeps, body: unknown, attempts: number): Promise<void> {
  const parsed = taskMessageSchema.safeParse(body);
  if (!parsed.success) {
    logEvent({ level: 'error', code: 'ERR_INVALID_REQUEST', queue: 'pfp-tasks' });
    return;
  }
  try {
    await runTask(deps, parsed.data);
  } catch (error) {
    logEvent({ level: 'error', code: 'ERR_INTERNAL', queue: 'pfp-tasks' });
    logDebugCause(error);
    if (attempts > TASK_MAX_RETRIES) await alertDeadLetter(deps, parsed.data);
    throw error;
  }
}

// Resends tasks whose send after commit failed (task_outbox_pending holds
// back rows sent less than a minute ago). Runs every minute, so it is gated
// like sweepOutbox: with no outbox marker write in the last 15 minutes it
// reads one KV key and leaves Neon asleep. Every Worker path that writes a
// task_outbox row touches the marker (a request create or transition
// records an event; close begin and Stripe events touch it themselves);
// pnpm admin writes it for the rows it makes (scripts/open-task-sweep.ts).
// Rows left by a pfp-tasks outage longer than the window wait for the next
// write or pnpm admin tasks:sweep (docs/runbooks/task-outbox.md).
// Returns null when the gate was closed.
export async function sweepTasks(deps: TaskDeps): Promise<number | null> {
  const last = await readOutboxMarker(deps.outboxMarker);
  if (last === null || deps.clock.now().getTime() - last.getTime() > SWEEP_WINDOW_MS) return null;
  const pending = await runInTransaction(deps.providerDatabase, { role: 'pfp_provider', apiKeyHMAC: null, clockOverride: deps.clock.override() },
    async (tx) => readPendingTasks(tx, SWEEP_LIMIT));
  await enqueueTasks(deps.tasks, pending);
  return pending.length;
}
