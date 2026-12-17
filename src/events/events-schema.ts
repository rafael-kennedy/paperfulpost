import { sql } from 'drizzle-orm';
import { check, customType, index, pgTable, text, timestamp, uniqueIndex, uuid } from 'drizzle-orm/pg-core';
import { classifyTable } from '@/database/classification';
import { accountsTable } from '@/accounts/accounts-schema';

const timestamps = { withTimezone: true } as const;

// A Postgres xid8: 64 bits, never wraps. Read as text; nothing in the app
// reads it at all, it only orders and gates the event list.
const transactionIDType = customType<{ data: string; driverData: string }>({ dataType: () => 'xid8' });

// The event log behind webhooks and polling, kept 30 days. object_id names
// the object (sr_, file_ and later others) without a foreign key, so an
// event type for a new object needs no schema change.
export const eventsTable = pgTable('events', {
  id: text('id').primaryKey(),
  accountID: text('account_id').notNull().references(() => accountsTable.id),
  mode: text('mode').notNull(),
  type: text('type').notNull(),
  objectID: text('object_id').notNull(),
  // The snapshot holds metadata, so it is sealed under the request's key
  // (R1-9) with request_id naming that key; null for account events.
  // delete_data sets the snapshot to null (R3-2): the event stays, its
  // copy of the request does not.
  requestID: text('request_id'),
  snapshotSealed: text('snapshot_sealed'),
  apiVersion: text('api_version').notNull(),
  createdAt: timestamp('created_at', timestamps).notNull().defaultNow(),
  // The writing transaction's top-level ID, always the column default
  // (pfp_app has no insert grant on it). GET /v1/events lists by
  // (transaction_id, created_at, id) and only below the oldest running
  // transaction, so an event cannot commit behind a cursor already handed
  // out (plan 0002, Deviations, "Event log position").
  transactionID: transactionIDType('transaction_id').notNull().default(sql`pg_current_xact_id()`),
}, (t) => [
  index('events_account_idx').on(t.accountID, t.mode, t.createdAt, t.id),
  index('events_position_idx').on(t.accountID, t.mode, t.transactionID, t.createdAt, t.id),
  check('events_mode', sql`${t.mode} in ('test', 'live')`),
  check('events_id_prefix', sql`${t.id} like 'evt\\_%'`),
]);

export const eventsClassified = classifyTable(eventsTable, {
  id: { classification: 'internal' },
  accountID: { classification: 'internal' },
  mode: { classification: 'internal' },
  type: { classification: 'internal' },
  objectID: { classification: 'internal' },
  requestID: { classification: 'internal' },
  snapshotSealed: { classification: 'confidential' },
  apiVersion: { classification: 'internal' },
  createdAt: { classification: 'internal' },
  transactionID: { classification: 'internal' },
});

// One row per event, written in the event's transaction (R2-1). The queue
// consumer sets dispatched_at once every endpoint has a delivery row; the
// sweeper re-enqueues rows still undispatched (unit 4).
export const eventOutboxTable = pgTable('event_outbox', {
  id: uuid('id').primaryKey().defaultRandom(),
  eventID: text('event_id').notNull().references(() => eventsTable.id),
  accountID: text('account_id').notNull().references(() => accountsTable.id),
  mode: text('mode').notNull(),
  createdAt: timestamp('created_at', timestamps).notNull().defaultNow(),
  enqueuedAt: timestamp('enqueued_at', timestamps).notNull().defaultNow(),
  dispatchedAt: timestamp('dispatched_at', timestamps),
}, (t) => [
  uniqueIndex('event_outbox_event_unique').on(t.eventID),
  index('event_outbox_undispatched_idx').on(t.enqueuedAt).where(sql`${t.dispatchedAt} is null`),
  check('event_outbox_mode', sql`${t.mode} in ('test', 'live')`),
]);

export const eventOutboxClassified = classifyTable(eventOutboxTable, {
  id: { classification: 'internal' },
  eventID: { classification: 'internal' },
  accountID: { classification: 'internal' },
  mode: { classification: 'internal' },
  createdAt: { classification: 'internal' },
  enqueuedAt: { classification: 'internal' },
  dispatchedAt: { classification: 'internal' },
});
