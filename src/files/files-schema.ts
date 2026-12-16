import { sql } from 'drizzle-orm';
import { check, index, integer, pgTable, text, timestamp } from 'drizzle-orm/pg-core';
import { classifyTable } from '@/database/classification';
import { accountsTable } from '@/accounts/accounts-schema';

const timestamps = { withTimezone: true } as const;

// A stored PDF (purpose document) or scan. The object in R2 is sealed by
// the vault in 64 KB chunks; a file uploaded before its request exists has
// its own data key, with the file ID in the associated data.
export const filesTable = pgTable('files', {
  id: text('id').primaryKey(),
  accountID: text('account_id').notNull().references(() => accountsTable.id),
  mode: text('mode').notNull(),
  purpose: text('purpose').notNull(),
  objectKey: text('object_key'),
  sha256: text('sha256').notNull(),
  pageCount: integer('page_count').notNull(),
  byteSize: integer('byte_size').notNull(),
  dataKeyWrapped: text('data_key_wrapped').notNull(),
  keyVersion: integer('key_version').notNull().default(1),
  createdAt: timestamp('created_at', timestamps).notNull().defaultNow(),
  deletedAt: timestamp('deleted_at', timestamps),
}, (t) => [
  index('files_account_idx').on(t.accountID, t.mode, t.createdAt),
  check('files_mode', sql`${t.mode} in ('test', 'live')`),
  check('files_purpose', sql`${t.purpose} in ('document', 'scan')`),
  check('files_id_prefix', sql`${t.id} like 'file\\_%'`),
  check('files_sizes', sql`${t.pageCount} >= 0 and ${t.byteSize} >= 0`),
  // Deleting a file's data removes its object; the row stays as evidence.
  check('files_deleted_has_no_object', sql`${t.deletedAt} is null or ${t.objectKey} is null`),
]);

export const filesClassified = classifyTable(filesTable, {
  id: { classification: 'internal' },
  accountID: { classification: 'internal' },
  mode: { classification: 'internal' },
  purpose: { classification: 'internal' },
  // The object behind it is restricted (any caller PDF, R1-3); the key is not.
  objectKey: { classification: 'internal' },
  sha256: { classification: 'internal' },
  pageCount: { classification: 'internal' },
  byteSize: { classification: 'internal' },
  dataKeyWrapped: { classification: 'restricted' },
  keyVersion: { classification: 'internal' },
  createdAt: { classification: 'internal' },
  deletedAt: { classification: 'internal' },
});
