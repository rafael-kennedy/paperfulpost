import { sql } from 'drizzle-orm';
import { check, index, integer, pgTable, text, timestamp } from 'drizzle-orm/pg-core';
import { classifyTable } from '@/database/classification';
import { accountsTable } from '@/accounts/accounts-schema';

const timestamps = { withTimezone: true } as const;

// One export of an account's data in one mode, written to R2 in parts
// and served to its account user until delete_due, a day after creation,
// when the deadlines Worker removes the object and sets deleted_at.
export const accountExportsTable = pgTable('account_exports', {
  id: text('id').primaryKey(),
  accountID: text('account_id').notNull().references(() => accountsTable.id),
  mode: text('mode').notNull(),
  status: text('status').notNull(),
  objectKey: text('object_key').notNull(),
  sizeBytes: integer('size_bytes'),
  createdAt: timestamp('created_at', timestamps).notNull().defaultNow(),
  completedAt: timestamp('completed_at', timestamps),
  deleteDue: timestamp('delete_due', timestamps).notNull(),
  deletedAt: timestamp('deleted_at', timestamps),
}, (t) => [
  index('account_exports_account_idx').on(t.accountID, t.mode, t.createdAt),
  index('account_exports_delete_due_idx').on(t.deleteDue).where(sql`${t.deletedAt} is null`),
  check('account_exports_id_prefix', sql`${t.id} like 'exp\\_%'`),
  check('account_exports_mode', sql`${t.mode} in ('test', 'live')`),
  check('account_exports_status', sql`${t.status} in ('building', 'ready', 'failed', 'too_large')`),
  check('account_exports_completed', sql`(${t.status} = 'building') = (${t.completedAt} is null)
    and (${t.status} = 'ready') = (${t.sizeBytes} is not null)`),
]);

export const accountExportsClassified = classifyTable(accountExportsTable, {
  id: { classification: 'internal' },
  accountID: { classification: 'internal' },
  mode: { classification: 'internal' },
  status: { classification: 'internal' },
  objectKey: { classification: 'internal' },
  sizeBytes: { classification: 'internal' },
  createdAt: { classification: 'internal' },
  completedAt: { classification: 'internal' },
  deleteDue: { classification: 'internal' },
  deletedAt: { classification: 'internal' },
});
