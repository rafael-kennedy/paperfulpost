import { sql } from 'drizzle-orm';
import { check, foreignKey, pgSequence, pgTable, text, timestamp, unique } from 'drizzle-orm/pg-core';
import { classifyTable } from '@/database/classification';
import { requestsTable } from '@/requests/requests-schema';

// Serial numbers for Intelligent Mail barcodes. USPS asks that one not
// repeat within 45 days.
export const imbSerialSequence = pgSequence('imb_serial');

// What IV-MTR reported about a returned envelope. physical: a machine read
// the piece; logical: USPS inferred the event without reading it.
export const postalEventsTable = pgTable('postal_events', {
  requestID: text('request_id').notNull(),
  accountID: text('account_id').notNull(),
  mode: text('mode').notNull(),
  // IV-MTR gives the facility's local time with no offset; kept as UTC.
  occurredAt: timestamp('occurred_at', { withTimezone: true }).notNull(),
  facilityZIP: text('facility_zip'),
  operation: text('operation').notNull(),
  kind: text('kind').notNull(),
}, (t) => [
  foreignKey({ name: 'postal_events_request_owner', columns: [t.requestID, t.accountID, t.mode], foreignColumns: [requestsTable.id, requestsTable.accountID, requestsTable.mode] }),
  // A later pull reports the same events again.
  unique('postal_events_scan').on(t.requestID, t.occurredAt, t.operation, t.facilityZIP).nullsNotDistinct(),
  check('postal_events_kind', sql`${t.kind} in ('physical', 'logical')`),
]);

export const postalEventsClassified = classifyTable(postalEventsTable, {
  requestID: { classification: 'internal' },
  accountID: { classification: 'internal' },
  mode: { classification: 'internal' },
  occurredAt: { classification: 'confidential' },
  facilityZIP: { classification: 'confidential' },
  operation: { classification: 'internal' },
  kind: { classification: 'internal' },
});
