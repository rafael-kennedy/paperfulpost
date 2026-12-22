// The pfp-tasks queue's consumer and sweep, run by the API Worker as
// pfp_provider. A task that throws is retried by the queue (max_retries
// 10 in workers/api/wrangler.jsonc) on a schedule that spreads the
// retries inside Lob's 24-hour idempotency window, then moves to the dead
// letter queue pfp-tasks-dlq, which nothing consumes: its messages wait
// there for the runbook's re-drive.
import { runInTransaction } from '@/database/database-contract';
import { logDebugCause, logEvent } from '@/logging/logging-contract';
import { runSendLetterTask, type SendLetterDeps } from '@/mail/send-letter-task';
import { ALERT_LETTER_DEAD_LETTER } from '@/ops-alerts/ops-alerts-shared';
import { enqueueTasks, readPendingTasks, taskMessageSchema, type TaskMessage, type TaskQueue } from '@/tasks/tasks-contract';
import { createAppError } from '@/errors/app-error';

export const TASK_MAX_RETRIES = 10;

// Seconds before retry n (1-based): about 17 hours in all.
const RETRY_DELAYS_SECONDS = [60, 120, 300, 600, 1800, 3600, 7200, 10_800, 14_400, 21_600] as const;
const LAST_DELAY_SECONDS = 21_600;
// Rows the sweep resends in one pass.
const SWEEP_LIMIT = 100;

export type TaskDeps = SendLetterDeps & { readonly tasks: TaskQueue };

// The delay before the retry that follows delivery attempt n (1-based).
export function readTaskRetryDelaySeconds(attempts: number): number {
  return RETRY_DELAYS_SECONDS[attempts - 1] ?? LAST_DELAY_SECONDS;
}

async function runTask(deps: TaskDeps, task: TaskMessage): Promise<void> {
  switch (task.task) {
    case 'send_letter':
      return runSendLetterTask(deps, task);
    case 'close_account':
      // Account close is not built yet: retried, then held in the dead
      // letter queue for re-drive once it is.
      throw createAppError('ERR_INTERNAL');
  }
}

// One delivery of a message, attempt counting from 1. Throws to have the
// queue retry it. A body that is not a task can never succeed and is
// dropped. The last attempt of a letter alerts the operator before the
// message goes to the dead letter queue: the request stays at printing,
// unrefunded, since whether Lob has the letter is unknown.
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
    if (attempts > TASK_MAX_RETRIES && parsed.data.task === 'send_letter') {
      await deps.alertOperator(ALERT_LETTER_DEAD_LETTER, { request: parsed.data.requestID });
    }
    throw error;
  }
}

// Resends tasks whose send after commit failed (task_outbox_pending holds
// back rows sent less than a minute ago).
export async function sweepTasks(deps: TaskDeps): Promise<void> {
  const pending = await runInTransaction(deps.providerDatabase, { role: 'pfp_provider', apiKeyHMAC: null, clockOverride: deps.clock.override() },
    async (tx) => readPendingTasks(tx, SWEEP_LIMIT));
  await enqueueTasks(deps.tasks, pending);
}
