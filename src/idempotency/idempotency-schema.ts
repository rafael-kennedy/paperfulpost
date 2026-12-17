import { sql } from 'drizzle-orm';
import { check, index, integer, pgTable, text, timestamp, uniqueIndex, uuid } from 'drizzle-orm/pg-core';
import { classifyTable } from '@/database/classification';
import { accountsTable } from '@/accounts/accounts-schema';

const timestamps = { withTimezone: true } as const;

// Unique per account and mode, so two accounts using one key never meet.
// Kept 24 hours. The saved response never holds signer_url or pdf_url, and
// is sealed under request_id's key because it holds metadata (R1-9).
export const idempotencyKeysTable = pgTable('idempotency_keys', {
  id: uuid('id').primaryKey().defaultRandom(),
  accountID: text('account_id').notNull().references(() => accountsTable.id),
  mode: text('mode').notNull(),
  key: text('key').notNull(),
  // SHA-256 of the method, path and body.
  // SHA-256 of the method, path and body; after delete_data, 'deleted:'
  // and the route (plan 0003, V1-2).
  requestSHA256: text('request_sha256').notNull(),
  // The method and path the key was claimed on, for example
  // 'POST /v1/signature_requests'. Paths hold IDs only, no personal data.
  route: text('route').notNull(),
  responseStatus: integer('response_status'),
  requestID: text('request_id'),
  responseSealed: text('response_sealed'),
  createdAt: timestamp('created_at', timestamps).notNull().defaultNow(),
  expiresAt: timestamp('expires_at', timestamps).notNull(),
}, (t) => [
  uniqueIndex('idempotency_keys_unique').on(t.accountID, t.mode, t.key),
  // Serves the cleanup of expired rows on claim (plan 0003).
  index('idempotency_keys_expiry_idx').on(t.accountID, t.mode, t.expiresAt),
  check('idempotency_keys_mode', sql`${t.mode} in ('test', 'live')`),
  check('idempotency_keys_key_length', sql`length(${t.key}) between 1 and 255`),
]);

export const idempotencyKeysClassified = classifyTable(idempotencyKeysTable, {
  id: { classification: 'internal' },
  accountID: { classification: 'internal' },
  mode: { classification: 'internal' },
  key: { classification: 'internal' },
  requestSHA256: { classification: 'internal' },
  route: { classification: 'internal' },
  responseStatus: { classification: 'internal' },
  requestID: { classification: 'internal' },
  responseSealed: { classification: 'confidential' },
  createdAt: { classification: 'internal' },
  expiresAt: { classification: 'internal' },
});
