import { sql } from 'drizzle-orm';
import { check, index, pgTable, text, timestamp, uuid } from 'drizzle-orm/pg-core';
import { classifyTable } from '@/database/classification';
import { accountsTable } from '@/accounts/accounts-schema';

const timestamps = { withTimezone: true } as const;

// Work for the pfp-tasks queue, written in the transaction that makes the
// work necessary, as event_outbox is for webhooks. The writer sends the
// row's ID to the queue after commit; the consumer sets dispatched_at when
// it first receives it, and a sweep re-sends rows still undispatched, so a
// failed send after commit is never lost. subject_id is the request for
// send_letter and the account for close_account; mode is the request's,
// or for close_account the mode whose money asked for it.
export const taskOutboxTable = pgTable('task_outbox', {
  id: uuid('id').primaryKey().defaultRandom(),
  accountID: text('account_id').notNull().references(() => accountsTable.id),
  mode: text('mode').notNull(),
  task: text('task').notNull(),
  subjectID: text('subject_id').notNull(),
  createdAt: timestamp('created_at', timestamps).notNull().defaultNow(),
  enqueuedAt: timestamp('enqueued_at', timestamps).notNull().defaultNow(),
  dispatchedAt: timestamp('dispatched_at', timestamps),
}, (t) => [
  index('task_outbox_undispatched_idx').on(t.enqueuedAt).where(sql`${t.dispatchedAt} is null`),
  check('task_outbox_mode', sql`${t.mode} in ('test', 'live')`),
  check('task_outbox_task', sql`(${t.task} = 'send_letter' and ${t.subjectID} like 'sr\\_%')
    or (${t.task} = 'close_account' and ${t.subjectID} = ${t.accountID})`),
]);

export const taskOutboxClassified = classifyTable(taskOutboxTable, {
  id: { classification: 'internal' },
  accountID: { classification: 'internal' },
  mode: { classification: 'internal' },
  task: { classification: 'internal' },
  subjectID: { classification: 'internal' },
  createdAt: { classification: 'internal' },
  enqueuedAt: { classification: 'internal' },
  dispatchedAt: { classification: 'internal' },
});
