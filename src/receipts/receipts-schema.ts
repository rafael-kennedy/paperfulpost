import { sql } from 'drizzle-orm';
import { check, foreignKey, integer, pgTable, primaryKey, text, timestamp } from 'drizzle-orm/pg-core';
import { accountsTable } from '@/accounts/accounts-schema';
import { classifyTable } from '@/database/classification';
import { requestsTable } from '@/requests/requests-schema';

const timestamps = { withTimezone: true } as const;

// The signed receipt of a traceability account's request, built once when
// the request is final: a compact JWS by the vault's key for the request's
// mode, over every custody entry up to through_seq, whose hash is
// final_hash. Written only by receipt_record.
export const receiptsTable = pgTable('receipts', {
  requestID: text('request_id').primaryKey(),
  accountID: text('account_id').notNull().references(() => accountsTable.id),
  mode: text('mode').notNull(),
  jws: text('jws').notNull(),
  finalHash: text('final_hash').notNull(),
  throughSeq: integer('through_seq').notNull(),
  createdAt: timestamp('created_at', timestamps).notNull(),
}, (t) => [
  foreignKey({ name: 'receipts_request_owner_fk', columns: [t.requestID, t.accountID, t.mode], foreignColumns: [requestsTable.id, requestsTable.accountID, requestsTable.mode] }),
  check('receipts_mode', sql`${t.mode} in ('test', 'live')`),
  check('receipts_final_hash', sql`${t.finalHash} ~ '^[0-9a-f]{64}$'`),
  check('receipts_through_seq', sql`${t.throughSeq} >= 1`),
]);

export const receiptsClassified = classifyTable(receiptsTable, {
  requestID: { classification: 'internal' },
  accountID: { classification: 'internal' },
  mode: { classification: 'internal' },
  // IDs, codes and hashes only: no scan content and no personal data.
  jws: { classification: 'internal' },
  finalHash: { classification: 'internal' },
  throughSeq: { classification: 'internal' },
  createdAt: { classification: 'internal' },
});

// A signed addendum: the custody entries appended after the receipt (or
// the previous addendum), seq 1, 2, ... per request, each naming the
// receipt's final hash and the hash it continues from.
export const receiptAddendaTable = pgTable('receipt_addenda', {
  requestID: text('request_id').notNull(),
  seq: integer('seq').notNull(),
  accountID: text('account_id').notNull().references(() => accountsTable.id),
  mode: text('mode').notNull(),
  jws: text('jws').notNull(),
  finalHash: text('final_hash').notNull(),
  throughSeq: integer('through_seq').notNull(),
  createdAt: timestamp('created_at', timestamps).notNull(),
}, (t) => [
  primaryKey({ name: 'receipt_addenda_pk', columns: [t.requestID, t.seq] }),
  foreignKey({ name: 'receipt_addenda_request_owner_fk', columns: [t.requestID, t.accountID, t.mode], foreignColumns: [requestsTable.id, requestsTable.accountID, requestsTable.mode] }),
  check('receipt_addenda_mode', sql`${t.mode} in ('test', 'live')`),
  check('receipt_addenda_seq', sql`${t.seq} >= 1`),
  check('receipt_addenda_final_hash', sql`${t.finalHash} ~ '^[0-9a-f]{64}$'`),
]);

export const receiptAddendaClassified = classifyTable(receiptAddendaTable, {
  requestID: { classification: 'internal' },
  seq: { classification: 'internal' },
  accountID: { classification: 'internal' },
  mode: { classification: 'internal' },
  jws: { classification: 'internal' },
  finalHash: { classification: 'internal' },
  throughSeq: { classification: 'internal' },
  createdAt: { classification: 'internal' },
});
