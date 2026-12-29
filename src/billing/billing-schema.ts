import { sql } from 'drizzle-orm';
import { check, index, integer, pgTable, primaryKey, text, timestamp, uniqueIndex, uuid } from 'drizzle-orm/pg-core';
import { classifyTable } from '@/database/classification';
import { accountsTable } from '@/accounts/accounts-schema';
import { requestsTable } from '@/requests/requests-schema';
import { topUpsTable } from '@/payments/payments-schema';

const timestamps = { withTimezone: true } as const;

// Prices with an effective date; a change never rewrites a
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
// then settled or refunded.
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
  // One of each line per request, but a hold may be extended more than
  // once, each extension its own hold_extension line.
  uniqueIndex('request_charges_line_unique').on(t.requestID, t.line).where(sql`${t.line} <> 'hold_extension'`),
  check('request_charges_mode', sql`${t.mode} in ('test', 'live')`),
  check('request_charges_amounts', sql`${t.quantity} >= 1 and ${t.unitCents} >= 0 and ${t.cents} >= 0`),
  // Never both settled and refunded.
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

// The ledger kinds and the sign of their cents, which is their effect on
// available, except settle: its cents are the amount that moved from
// refundable to settled, and available does not change.
export const LEDGER_CREDIT_KINDS = ['top_up', 'refund', 'refund_to_card_failed', 'dispute_reversal'] as const;
export const LEDGER_DEBIT_KINDS = ['charge', 'refund_to_card', 'refund_owed', 'refund_fee', 'dispute', 'dispute_fee'] as const;

function listKinds(kinds: readonly string[]) {
  return sql.raw(kinds.map((kind) => `'${kind}'`).join(', '));
}

// Append-only: rows are written only by ledger_append, and no role may
// update or delete one (grants plus a trigger in billing-functions.sql).
// request_id has no foreign key, as events.object_id, so the ledger
// outlives any change to request rows; ledger_append checks it at write.
// provider_object_id makes a retried provider path write once; charge,
// refund and settle leave it null.
export const ledgerEntriesTable = pgTable('ledger_entries', {
  id: text('id').primaryKey(),
  accountID: text('account_id').notNull().references(() => accountsTable.id),
  mode: text('mode').notNull(),
  kind: text('kind').notNull(),
  cents: integer('cents').notNull(),
  requestID: text('request_id'),
  topUpID: text('top_up_id').references(() => topUpsTable.id),
  providerObjectID: text('provider_object_id'),
  reason: text('reason'),
  createdAt: timestamp('created_at', timestamps).notNull().defaultNow(),
}, (t) => [
  uniqueIndex('ledger_entries_provider_object_unique').on(t.kind, t.providerObjectID),
  index('ledger_entries_account_idx').on(t.accountID, t.mode, t.createdAt),
  index('ledger_entries_request_idx').on(t.requestID),
  check('ledger_entries_id_prefix', sql`${t.id} like 'le\\_%'`),
  check('ledger_entries_mode', sql`${t.mode} in ('test', 'live')`),
  check('ledger_entries_kind_sign', sql`(${t.kind} in (${listKinds(LEDGER_CREDIT_KINDS)}) and ${t.cents} > 0)
    or (${t.kind} in (${listKinds(LEDGER_DEBIT_KINDS)}) and ${t.cents} < 0)
    or (${t.kind} = 'settle' and ${t.cents} > 0)
    or (${t.kind} = 'adjustment' and ${t.cents} <> 0 and ${t.reason} is not null)`),
  check('ledger_entries_request_kinds', sql`${t.kind} not in ('charge', 'refund', 'settle') or ${t.requestID} is not null`),
]);

export const ledgerEntriesClassified = classifyTable(ledgerEntriesTable, {
  id: { classification: 'internal' },
  accountID: { classification: 'internal' },
  mode: { classification: 'internal' },
  kind: { classification: 'confidential' },
  cents: { classification: 'confidential' },
  requestID: { classification: 'internal' },
  topUpID: { classification: 'internal' },
  providerObjectID: { classification: 'internal' },
  reason: { classification: 'confidential' },
  createdAt: { classification: 'internal' },
});

// The sum of the ledger's effects on available, per account and mode.
// ledger_append locks this row, so it is the one place two spends of one
// account serialize. Test mode may go negative: test mode is free.
export const accountBalancesTable = pgTable('account_balances', {
  accountID: text('account_id').notNull().references(() => accountsTable.id),
  mode: text('mode').notNull(),
  availableCents: integer('available_cents').notNull().default(0),
  updatedAt: timestamp('updated_at', timestamps).notNull().defaultNow(),
}, (t) => [
  primaryKey({ name: 'account_balances_pkey', columns: [t.accountID, t.mode] }),
  check('account_balances_mode', sql`${t.mode} in ('test', 'live')`),
]);

export const accountBalancesClassified = classifyTable(accountBalancesTable, {
  accountID: { classification: 'internal' },
  mode: { classification: 'internal' },
  availableCents: { classification: 'confidential' },
  updatedAt: { classification: 'internal' },
});

// Slots taken against the vendor and email budgets, per period. account_id
// is '*' for a global counter, so it has no foreign key. Written only by
// spend_counter_take, except the auth Worker's hourly counters for the
// account's one user (password_failure, second_factor_failure and
// reset_email), which src/auth/auth-functions.sql writes.
const SPEND_COUNTERS = [
  'letter', 'verification', 'auth_email', 'signer_email', 'signer_email_live', 'signer_email_test', 'password_failure', 'second_factor_failure', 'reset_email',
] as const;

export const spendCountersTable = pgTable('spend_counters', {
  counter: text('counter').notNull(),
  accountID: text('account_id').notNull(),
  periodStart: timestamp('period_start', timestamps).notNull(),
  used: integer('used').notNull().default(0),
}, (t) => [
  primaryKey({ name: 'spend_counters_pkey', columns: [t.counter, t.accountID, t.periodStart] }),
  check('spend_counters_counter', sql`${t.counter} in (${listKinds(SPEND_COUNTERS)})`),
  check('spend_counters_used', sql`${t.used} >= 0`),
]);

export const spendCountersClassified = classifyTable(spendCountersTable, {
  counter: { classification: 'internal' },
  accountID: { classification: 'internal' },
  periodStart: { classification: 'internal' },
  used: { classification: 'internal' },
});
