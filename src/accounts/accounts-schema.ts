import { sql } from 'drizzle-orm';
import { check, index, integer, pgTable, text, timestamp, uniqueIndex, uuid } from 'drizzle-orm/pg-core';
import { classifyTable } from '@/database/classification';

const timestamps = { withTimezone: true } as const;

// The paying party. close_state is null while the account is open,
// 'closing' from the moment close revokes its keys and sessions, and
// 'closed' once no balance is left to refund. Freezes live in
// account_freezes, one row per hold.
export const accountsTable = pgTable('accounts', {
  id: text('id').primaryKey(),
  name: text('name').notNull(),
  // Per-account HMAC key for metadata_index, name_hmac and address_hmac,
  // wrapped by ACCOUNT_KEY_KEK inside the vault. Never unwrapped
  // outside the vault.
  indexKeyWrapped: text('index_key_wrapped').notNull(),
  indexKeyVersion: integer('index_key_version').notNull().default(1),
  apiVersion: text('api_version').notNull().default('2027-01-15'),
  features: text('features').array().notNull().default(sql`'{}'::text[]`),
  // mailto: or https: only, checked at write and at render.
  supportContact: text('support_contact'),
  // The business profile the go-live checklist asks for, beside name and
  // support contact.
  website: text('website'),
  useCase: text('use_case'),
  lowBalanceCents: integer('low_balance_cents'),
  createdAt: timestamp('created_at', timestamps).notNull().defaultNow(),
  closeState: text('close_state'),
  closingAt: timestamp('closing_at', timestamps),
  closedAt: timestamp('closed_at', timestamps),
}, (t) => [
  check('accounts_id_prefix', sql`${t.id} like 'acct\\_%'`),
  check('accounts_features_known', sql`${t.features} <@ array['traceability', 'email_delivery']::text[]`),
  check('accounts_website_https', sql`${t.website} is null or ${t.website} like 'https://%'`),
  check('accounts_close_state', sql`(${t.closeState} is null and ${t.closingAt} is null and ${t.closedAt} is null)
    or (${t.closeState} = 'closing' and ${t.closingAt} is not null and ${t.closedAt} is null)
    or (${t.closeState} = 'closed' and ${t.closingAt} is not null and ${t.closedAt} is not null)`),
]);

export const accountsClassified = classifyTable(accountsTable, {
  id: { classification: 'internal' },
  name: { classification: 'confidential' },
  indexKeyWrapped: { classification: 'restricted' },
  indexKeyVersion: { classification: 'internal' },
  apiVersion: { classification: 'internal' },
  features: { classification: 'internal' },
  supportContact: { classification: 'confidential' },
  website: { classification: 'confidential' },
  useCase: { classification: 'confidential' },
  lowBalanceCents: { classification: 'confidential' },
  createdAt: { classification: 'internal' },
  closeState: { classification: 'internal' },
  closingAt: { classification: 'internal' },
  closedAt: { classification: 'internal' },
});

// The one freeze mechanism for disputes and staff suspension. The account
// is frozen while any row is uncleared. One row per Stripe dispute
// (dispute_id), and at most one open staff_suspension row. A lost
// dispute's row keeps lost_at and is never cleared. Live mode disputes
// only; test mode Stripe events never write here.
export const accountFreezesTable = pgTable('account_freezes', {
  id: uuid('id').primaryKey().defaultRandom(),
  accountID: text('account_id').notNull().references(() => accountsTable.id),
  reason: text('reason').notNull(),
  disputeID: text('dispute_id'),
  setAt: timestamp('set_at', timestamps).notNull().defaultNow(),
  // 'system' for a Stripe dispute, 'staff:<id>' for a suspension.
  setBy: text('set_by').notNull(),
  lostAt: timestamp('lost_at', timestamps),
  clearedAt: timestamp('cleared_at', timestamps),
}, (t) => [
  uniqueIndex('account_freezes_dispute_unique').on(t.disputeID),
  uniqueIndex('account_freezes_open_suspension_unique').on(t.accountID).where(sql`${t.reason} = 'staff_suspension' and ${t.clearedAt} is null`),
  index('account_freezes_open_idx').on(t.accountID).where(sql`${t.clearedAt} is null`),
  check('account_freezes_reason', sql`${t.reason} in ('dispute', 'staff_suspension')`),
  check('account_freezes_dispute_id', sql`(${t.reason} = 'dispute') = (${t.disputeID} is not null)`),
  check('account_freezes_lost', sql`${t.lostAt} is null or (${t.reason} = 'dispute' and ${t.clearedAt} is null)`),
]);

export const accountFreezesClassified = classifyTable(accountFreezesTable, {
  id: { classification: 'internal' },
  accountID: { classification: 'internal' },
  reason: { classification: 'internal' },
  disputeID: { classification: 'internal' },
  setAt: { classification: 'internal' },
  setBy: { classification: 'internal' },
  lostAt: { classification: 'internal' },
  clearedAt: { classification: 'internal' },
});

// Keys are stored only as HMAC(API_KEY_PEPPER, key). The database derives
// the account and mode from that HMAC (identity-helpers.sql); nothing else
// is trusted as identity.
export const apiKeysTable = pgTable('api_keys', {
  id: text('id').primaryKey(),
  accountID: text('account_id').notNull().references(() => accountsTable.id),
  mode: text('mode').notNull(),
  name: text('name').notNull(),
  keyHMAC: text('key_hmac').notNull(),
  // The last four characters, for display ("pfp_test_...a1b2").
  keyHint: text('key_hint').notNull(),
  createdAt: timestamp('created_at', timestamps).notNull().defaultNow(),
  revokedAt: timestamp('revoked_at', timestamps),
}, (t) => [
  uniqueIndex('api_keys_hmac_unique').on(t.keyHMAC),
  index('api_keys_account_idx').on(t.accountID, t.mode),
  check('api_keys_mode', sql`${t.mode} in ('test', 'live')`),
  check('api_keys_id_prefix', sql`${t.id} like 'key\\_%'`),
]);

export const apiKeysClassified = classifyTable(apiKeysTable, {
  id: { classification: 'internal' },
  accountID: { classification: 'internal' },
  mode: { classification: 'internal' },
  name: { classification: 'internal' },
  keyHMAC: { classification: 'restricted' },
  keyHint: { classification: 'internal' },
  createdAt: { classification: 'internal' },
  revokedAt: { classification: 'internal' },
});

// Origins allowed to frame the signer page, per account and mode.
// Stored as the serialized origin; the admin command parses and checks each at write.
export const embedOriginsTable = pgTable('embed_origins', {
  id: uuid('id').primaryKey().defaultRandom(),
  accountID: text('account_id').notNull().references(() => accountsTable.id),
  mode: text('mode').notNull(),
  origin: text('origin').notNull(),
  createdAt: timestamp('created_at', timestamps).notNull().defaultNow(),
}, (t) => [
  uniqueIndex('embed_origins_unique').on(t.accountID, t.mode, t.origin),
  check('embed_origins_mode', sql`${t.mode} in ('test', 'live')`),
  // A last line of defense under the URL parsing in accounts-shared.ts: scheme, host and
  // optional port only, and plain http only for localhost in test mode.
  // The port, if any, is 1 to 65535 with no leading zero and never the
  // scheme's default, so the stored text equals the browser's origin.
  check('embed_origins_shape', sql`${t.origin} ~ '^https?://[a-z0-9.-]+(:[1-9][0-9]{0,4})?$'`),
  check('embed_origins_port', sql`coalesce(substring(${t.origin} from ':([0-9]{1,5})$')::integer, 1) <= 65535
    and ${t.origin} !~ '^https://[^:]+:443$' and ${t.origin} !~ '^http://[^:]+:80$'`),
  check('embed_origins_http_local_test', sql`${t.origin} like 'https://%' or (${t.mode} = 'test' and ${t.origin} ~ '^http://localhost(:[1-9][0-9]{0,4})?$')`),
]);

export const embedOriginsClassified = classifyTable(embedOriginsTable, {
  id: { classification: 'internal' },
  accountID: { classification: 'internal' },
  mode: { classification: 'internal' },
  origin: { classification: 'internal' },
  createdAt: { classification: 'internal' },
});
