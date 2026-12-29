// The pfp-tasks queue: work that runs after a commit and may need many
// tries, such as posting a letter to Lob or refunding a closed account's
// balance. The work's transaction writes a task_outbox row; after commit
// the writer sends the row's message, and the consumer validates it with
// taskMessageSchema. Messages carry IDs only, never personal data.
import { sql } from 'drizzle-orm';
import { z } from 'zod';
import type { Mode } from '@/accounts/accounts-shared';
import { queryRows, type AppTransaction } from '@/database/database-contract';
import { logDebugCause, logEvent } from '@/logging/logging-contract';
import type { QueueProducer } from '@/queues/queues-contract';
import { taskOutboxTable } from '@/tasks/tasks-schema';

const TASK_QUEUE_NAME = 'pfp-tasks';

export const taskMessageSchema = z.discriminatedUnion('task', [
  z.object({ task: z.literal('send_letter'), taskID: z.uuid(), requestID: z.string().regex(/^sr_[A-Za-z0-9]+$/u) }),
  z.object({ task: z.literal('close_account'), taskID: z.uuid(), accountID: z.string().regex(/^acct_[A-Za-z0-9]+$/u) }),
]);
export type TaskMessage = z.infer<typeof taskMessageSchema>;
export type TaskQueue = QueueProducer<TaskMessage>;

const taskRowSchema = z.object({ task_id: z.uuid(), task: z.enum(['send_letter', 'close_account']), subject_id: z.string() });

// A task_outbox row (or task_outbox_pending's row) as its queue message.
function readTaskMessage(row: Record<string, unknown>): TaskMessage {
  const parsed = taskRowSchema.parse(row);
  const body = parsed.task === 'send_letter' ? { requestID: parsed.subject_id } : { accountID: parsed.subject_id };
  return taskMessageSchema.parse({ task: parsed.task, taskID: parsed.task_id, ...body });
}

// Inside the create transaction of a mailed request, as its caller (RLS
// holds the row to the caller's account and mode).
export async function insertSendLetterTask(
  tx: AppTransaction,
  owner: { readonly requestID: string; readonly accountID: string; readonly mode: Mode },
): Promise<TaskMessage> {
  const [row] = await tx.insert(taskOutboxTable)
    .values({ accountID: owner.accountID, mode: owner.mode, task: 'send_letter', subjectID: owner.requestID, createdAt: sql`app_now()`, enqueuedAt: sql`app_now()` })
    .returning({ task_id: taskOutboxTable.id, task: taskOutboxTable.task, subject_id: taskOutboxTable.subjectID });
  return readTaskMessage({ ...row });
}

// Whether a letter task was ever written for the request (under the
// caller's RLS): a request at printing without one was put there by a
// test helper or seed, and has no letter that could be in flight.
export async function hasSendLetterTask(tx: AppTransaction, requestID: string): Promise<boolean> {
  const rows = await queryRows(tx, sql`select 1 from task_outbox where task = 'send_letter' and subject_id = ${requestID} limit 1`);
  return rows.length > 0;
}

// For the sweep, as pfp_provider: the rows still undispatched a minute
// after their last send, as messages to send again.
export async function readPendingTasks(tx: AppTransaction, limit: number): Promise<TaskMessage[]> {
  const rows = await queryRows(tx, sql`select task_id, task, subject_id from task_outbox_pending(${limit})`);
  return rows.map(readTaskMessage);
}

// After the commit. A failed send is logged, not thrown: the rows are
// committed, and the sweep sends them again.
export async function enqueueTasks(queue: TaskQueue, messages: readonly TaskMessage[]): Promise<void> {
  if (messages.length === 0) return;
  try {
    await queue.sendBatch(messages.map((body) => ({ body })));
  } catch (error) {
    logEvent({ level: 'error', code: 'ERR_INTERNAL', queue: TASK_QUEUE_NAME });
    logDebugCause(error);
  }
}
