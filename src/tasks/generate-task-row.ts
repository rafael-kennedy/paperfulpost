import type { taskOutboxTable } from '@/tasks/tasks-schema';
import type { Rng } from '@/seed/create-rng';
import { daysAfterSeed } from '@/seed/seed-instant';

export type TaskRow = typeof taskOutboxTable.$inferInsert;

// A dispatched close_account task, or send_letter when a request is given.
export function generateTaskRow(overrides: Partial<TaskRow> & { readonly accountID: string; readonly requestID?: string }, rng: Rng): TaskRow {
  const { requestID, ...rest } = overrides;
  const createdAt = daysAfterSeed(-rng.integer(0, 30));
  return {
    id: rng.uuid(),
    mode: 'test',
    ...(requestID === undefined ? { task: 'close_account', subjectID: overrides.accountID } : { task: 'send_letter', subjectID: requestID }),
    createdAt,
    enqueuedAt: createdAt,
    dispatchedAt: rng.chance(0.8) ? createdAt : null,
    ...rest,
  };
}
