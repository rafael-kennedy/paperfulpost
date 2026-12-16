import { sql } from 'drizzle-orm';
import { check, index, integer, pgTable, text, timestamp, uniqueIndex, uuid } from 'drizzle-orm/pg-core';
import { classifyTable } from '@/database/classification';

const timestamps = { withTimezone: true } as const;

// The paying party. Plan A creates accounts with the seed and the dev admin
// command only; signup, billing and live mode are plan C.
export const accountsTable = pgTable('accounts', {
  id: text('id').primaryKey(),
  name: text('name').notNull(),
  // Per-account HMAC key for metadata_index, name_hmac and address_hmac,
  // wrapped by ACCOUNT_KEY_KEK inside the vault (R2-10). Never unwrapped
  // outside the vault.
  indexKeyWrapped: text('index_key_wrapped').notNull(),
  indexKeyVersion: integer('index_key_version').notNull().default(1),
  apiVersion: text('api_version').notNull().default('2027-01-15'),
  features: text('features').array().notNull().default(sql`'{}'::text[]`),
  // mailto: or https: only, checked at write (unit 2) and at render (unit 3).
  supportContact: text('support_contact'),
  lowBalanceCents: integer('low_balance_cents'),
  createdAt: timestamp('created_at', timestamps).notNull().defaultNow(),
  closedAt: timestamp('closed_at', timestamps),
  frozenAt: timestamp('frozen_at', timestamps),
  frozenReason: text('frozen_reason'),
}, (t) => [
  check('accounts_id_prefix', sql`${t.id} like 'acct\\_%'`),
  check('accounts_features_known', sql`${t.features} <@ array['traceability', 'email_delivery']::text[]`),
]);

export const accountsClassified = classifyTable(accountsTable, {
  id: { classification: 'internal' },
  name: { classification: 'confidential' },
  indexKeyWrapped: { classification: 'restricted' },
  indexKeyVersion: { classification: 'internal' },
  apiVersion: { classification: 'internal' },
  features: { classification: 'internal' },
  supportContact: { classification: 'confidential' },
  lowBalanceCents: { classification: 'confidential' },
  createdAt: { classification: 'internal' },
  closedAt: { classification: 'internal' },
  frozenAt: { classification: 'internal' },
  frozenReason: { classification: 'confidential' },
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

// Origins allowed to frame the signer page, per account and mode (R2-12).
// Stored as the serialized origin; unit 2 parses and checks each at write.
export const embedOriginsTable = pgTable('embed_origins', {
  id: uuid('id').primaryKey().defaultRandom(),
  accountID: text('account_id').notNull().references(() => accountsTable.id),
  mode: text('mode').notNull(),
  origin: text('origin').notNull(),
  createdAt: timestamp('created_at', timestamps).notNull().defaultNow(),
}, (t) => [
  uniqueIndex('embed_origins_unique').on(t.accountID, t.mode, t.origin),
  check('embed_origins_mode', sql`${t.mode} in ('test', 'live')`),
  // A last line of defense under unit 2's URL parsing: scheme, host and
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
