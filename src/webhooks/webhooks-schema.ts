import { sql } from 'drizzle-orm';
import { boolean, check, index, integer, pgTable, text, timestamp, uniqueIndex, uuid } from 'drizzle-orm/pg-core';
import { classifyTable } from '@/database/classification';
import { accountsTable } from '@/accounts/accounts-schema';
import { eventOutboxTable, eventsTable } from '@/events/events-schema';

const timestamps = { withTimezone: true } as const;

// At most 16 per account and mode, checked by the create route.
// Deleting sets deleted_at, so past deliveries keep their endpoint.
export const webhookEndpointsTable = pgTable('webhook_endpoints', {
  id: text('id').primaryKey(),
  accountID: text('account_id').notNull().references(() => accountsTable.id),
  mode: text('mode').notNull(),
  url: text('url').notNull(),
  // Wrapped by WEBHOOK_SECRET_KEK inside the vault; shown once at issue.
  secretWrapped: text('secret_wrapped').notNull(),
  secretKeyVersion: integer('secret_key_version').notNull().default(1),
  // After a rotation, the old secret also signs for 24 hours.
  previousSecretWrapped: text('previous_secret_wrapped'),
  previousKeyVersion: integer('previous_key_version'),
  previousSecretExpiresAt: timestamp('previous_secret_expires_at', timestamps),
  payloadStyle: text('payload_style').notNull().default('rich'),
  // {*} means every event type, as Stripe's ["*"]; never empty.
  enabledEvents: text('enabled_events').array().notNull().default(sql`'{*}'::text[]`),
  // The caller's metadata, sealed under the endpoint's own data
  // key, which is made when the endpoint first has metadata.
  dataKeyWrapped: text('data_key_wrapped'),
  keyVersion: integer('key_version'),
  metadataSealed: text('metadata_sealed'),
  // Not settable through the API until the add-on exists.
  staticIP: boolean('static_ip').notNull().default(false),
  createdAt: timestamp('created_at', timestamps).notNull().defaultNow(),
  updatedAt: timestamp('updated_at', timestamps).notNull().defaultNow(),
  deletedAt: timestamp('deleted_at', timestamps),
}, (t) => [
  index('webhook_endpoints_account_idx').on(t.accountID, t.mode),
  check('webhook_endpoints_mode', sql`${t.mode} in ('test', 'live')`),
  check('webhook_endpoints_style', sql`${t.payloadStyle} in ('rich', 'doorbell')`),
  check('webhook_endpoints_https', sql`${t.url} like 'https://%'`),
  check('webhook_endpoints_id_prefix', sql`${t.id} like 'we\\_%'`),
  check('webhook_endpoints_metadata_key', sql`${t.metadataSealed} is null or (${t.dataKeyWrapped} is not null and ${t.keyVersion} is not null)`),
  check('webhook_endpoints_previous_secret', sql`(${t.previousSecretWrapped} is null) = (${t.previousKeyVersion} is null)
    and (${t.previousSecretWrapped} is null) = (${t.previousSecretExpiresAt} is null)`),
  check('webhook_endpoints_enabled_events', sql`cardinality(${t.enabledEvents}) >= 1 and ('*' <> all(${t.enabledEvents}) or cardinality(${t.enabledEvents}) = 1)`),
]);

export const webhookEndpointsClassified = classifyTable(webhookEndpointsTable, {
  id: { classification: 'internal' },
  accountID: { classification: 'internal' },
  mode: { classification: 'internal' },
  url: { classification: 'internal' },
  secretWrapped: { classification: 'restricted' },
  secretKeyVersion: { classification: 'internal' },
  previousSecretWrapped: { classification: 'restricted' },
  previousKeyVersion: { classification: 'internal' },
  previousSecretExpiresAt: { classification: 'internal' },
  payloadStyle: { classification: 'internal' },
  enabledEvents: { classification: 'internal' },
  dataKeyWrapped: { classification: 'restricted' },
  keyVersion: { classification: 'internal' },
  metadataSealed: { classification: 'confidential' },
  staticIP: { classification: 'internal' },
  createdAt: { classification: 'internal' },
  updatedAt: { classification: 'internal' },
  deletedAt: { classification: 'internal' },
});

// One row per (outbox row, endpoint), inserted before the delivery message
// is sent, so a second copy of one outbox message sends nothing.
export const webhookDeliveriesTable = pgTable('webhook_deliveries', {
  id: uuid('id').primaryKey().defaultRandom(),
  outboxID: uuid('outbox_id').notNull().references(() => eventOutboxTable.id),
  endpointID: text('endpoint_id').notNull().references(() => webhookEndpointsTable.id),
  eventID: text('event_id').notNull().references(() => eventsTable.id),
  accountID: text('account_id').notNull().references(() => accountsTable.id),
  mode: text('mode').notNull(),
  status: text('status').notNull().default('pending'),
  attempts: integer('attempts').notNull().default(0),
  nextAttemptAt: timestamp('next_attempt_at', timestamps),
  // Set while an attempt is in flight: from delivery_claim to
  // delivery_finish. A claim older than 2 minutes is a crashed attempt and
  // may be taken again, so each attempt number is sent at most once unless
  // its Worker died mid-attempt.
  claimedAt: timestamp('claimed_at', timestamps),
  lastStatusCode: integer('last_status_code'),
  // The sent body holds metadata, so any stored copy is sealed.
  payloadSealed: text('payload_sealed'),
  createdAt: timestamp('created_at', timestamps).notNull().defaultNow(),
  updatedAt: timestamp('updated_at', timestamps).notNull().defaultNow(),
}, (t) => [
  uniqueIndex('webhook_deliveries_outbox_endpoint_unique').on(t.outboxID, t.endpointID),
  index('webhook_deliveries_due_idx').on(t.nextAttemptAt).where(sql`${t.status} = 'pending'`),
  check('webhook_deliveries_mode', sql`${t.mode} in ('test', 'live')`),
  check('webhook_deliveries_status', sql`${t.status} in ('pending', 'succeeded', 'failed')`),
  check('webhook_deliveries_attempts', sql`${t.attempts} between 0 and 11`),
  check('webhook_deliveries_claim', sql`${t.claimedAt} is null or (${t.status} = 'pending' and ${t.attempts} >= 1)`),
]);

export const webhookDeliveriesClassified = classifyTable(webhookDeliveriesTable, {
  id: { classification: 'internal' },
  outboxID: { classification: 'internal' },
  endpointID: { classification: 'internal' },
  eventID: { classification: 'internal' },
  accountID: { classification: 'internal' },
  mode: { classification: 'internal' },
  status: { classification: 'internal' },
  attempts: { classification: 'internal' },
  nextAttemptAt: { classification: 'internal' },
  claimedAt: { classification: 'internal' },
  lastStatusCode: { classification: 'internal' },
  payloadSealed: { classification: 'confidential' },
  createdAt: { classification: 'internal' },
  updatedAt: { classification: 'internal' },
});
