import { sql } from 'drizzle-orm';
import { check, index, integer, jsonb, pgTable, text, timestamp, uniqueIndex, uuid } from 'drizzle-orm/pg-core';
import { classifyTable } from '@/database/classification';
import { accountsTable } from '@/accounts/accounts-schema';

const timestamps = { withTimezone: true } as const;

// Append-only hash chain (plan 0006, Custody record). Rows are written only
// by custody_append, which computes seq, prev_hash and
// hash = SHA-256(prev_hash || RFC 8785 JSON of the row). No role may update
// a row, and only pfp_purge deletes chains past retention (plan B). One
// chain per request ("request:sr_..."); plan B adds the pickup chain, whose
// rows have no account.
export const custodyEventsTable = pgTable('custody_events', {
  id: uuid('id').primaryKey().defaultRandom(),
  chain: text('chain').notNull(),
  seq: integer('seq').notNull(),
  requestID: text('request_id'),
  accountID: text('account_id').references(() => accountsTable.id),
  mode: text('mode'),
  type: text('type').notNull(),
  actor: text('actor').notNull(),
  role: text('role'),
  body: jsonb('body').notNull(),
  prevHash: text('prev_hash').notNull(),
  hash: text('hash').notNull(),
  createdAt: timestamp('created_at', timestamps).notNull(),
}, (t) => [
  uniqueIndex('custody_events_chain_seq_unique').on(t.chain, t.seq),
  index('custody_events_request_idx').on(t.requestID),
  check('custody_events_mode', sql`${t.mode} is null or ${t.mode} in ('test', 'live')`),
  check('custody_events_seq', sql`${t.seq} >= 1`),
]);

export const custodyEventsClassified = classifyTable(custodyEventsTable, {
  id: { classification: 'internal' },
  chain: { classification: 'internal' },
  seq: { classification: 'internal' },
  requestID: { classification: 'internal' },
  accountID: { classification: 'internal' },
  mode: { classification: 'internal' },
  type: { classification: 'internal' },
  actor: { classification: 'internal' },
  role: { classification: 'internal' },
  // Hashes, IDs and codes only; never scan content or personal data.
  body: { classification: 'internal' },
  prevHash: { classification: 'internal' },
  hash: { classification: 'internal' },
  createdAt: { classification: 'internal' },
});
