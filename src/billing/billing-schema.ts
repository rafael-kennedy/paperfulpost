import { sql } from 'drizzle-orm';
import { check, index, integer, pgTable, text, timestamp, uniqueIndex, uuid } from 'drizzle-orm/pg-core';
import { classifyTable } from '@/database/classification';
import { accountsTable } from '@/accounts/accounts-schema';
import { requestsTable } from '@/requests/requests-schema';

const timestamps = { withTimezone: true } as const;

// Prices with an effective date (decision 12); a change never rewrites a
// charged request. Not account data: every role that prices reads it all.
export const priceListTable = pgTable('price_list', {
  id: uuid('id').primaryKey().defaultRandom(),
  line: text('line').notNull(),
  cents: integer('cents').notNull(),
  effectiveFrom: timestamp('effective_from', timestamps).notNull(),
}, (t) => [
  uniqueIndex('price_list_line_from_unique').on(t.line, t.effectiveFrom),
  check('price_list_cents', sql`${t.cents} >= 0`),
]);

export const priceListClassified = classifyTable(priceListTable, {
  id: { classification: 'public' },
  line: { classification: 'public' },
  cents: { classification: 'public' },
  effectiveFrom: { classification: 'public' },
});

// The lines a request was charged, each refundable until its work is done,
// then settled or refunded (plan 0006, Cleared versus refundable).
export const requestChargesTable = pgTable('request_charges', {
  id: uuid('id').primaryKey().defaultRandom(),
  requestID: text('request_id').notNull().references(() => requestsTable.id),
  accountID: text('account_id').notNull().references(() => accountsTable.id),
  mode: text('mode').notNull(),
  line: text('line').notNull(),
  quantity: integer('quantity').notNull().default(1),
  unitCents: integer('unit_cents').notNull(),
  cents: integer('cents').notNull(),
  state: text('state').notNull().default('refundable'),
  settlesOn: text('settles_on').notNull(),
  settledAt: timestamp('settled_at', timestamps),
  refundedAt: timestamp('refunded_at', timestamps),
  createdAt: timestamp('created_at', timestamps).notNull().defaultNow(),
}, (t) => [
  index('request_charges_account_idx').on(t.accountID, t.mode, t.state),
  uniqueIndex('request_charges_line_unique').on(t.requestID, t.line),
  check('request_charges_mode', sql`${t.mode} in ('test', 'live')`),
  check('request_charges_amounts', sql`${t.quantity} >= 1 and ${t.unitCents} >= 0 and ${t.cents} >= 0`),
  // Never both settled and refunded (plan 0006, Billing).
  check('request_charges_state', sql`(${t.state} = 'refundable' and ${t.settledAt} is null and ${t.refundedAt} is null)
    or (${t.state} = 'settled' and ${t.settledAt} is not null and ${t.refundedAt} is null)
    or (${t.state} = 'refunded' and ${t.refundedAt} is not null and ${t.settledAt} is null)`),
]);

export const requestChargesClassified = classifyTable(requestChargesTable, {
  id: { classification: 'internal' },
  requestID: { classification: 'internal' },
  accountID: { classification: 'internal' },
  mode: { classification: 'internal' },
  line: { classification: 'confidential' },
  quantity: { classification: 'confidential' },
  unitCents: { classification: 'confidential' },
  cents: { classification: 'confidential' },
  state: { classification: 'confidential' },
  settlesOn: { classification: 'internal' },
  settledAt: { classification: 'internal' },
  refundedAt: { classification: 'internal' },
  createdAt: { classification: 'internal' },
});
