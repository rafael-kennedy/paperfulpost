import { sql } from 'drizzle-orm';
import { check, index, pgTable, text, timestamp } from 'drizzle-orm/pg-core';
import { classifyTable } from '@/database/classification';
import { accountsTable } from '@/accounts/accounts-schema';
import { requestsTable } from '@/requests/requests-schema';

const timestamps = { withTimezone: true } as const;

// Lob's tracking events for a mailed request's outbound letter, in the
// order they happened (tracking.outbound.events). Lob's event ID is the
// key, so a redelivered webhook writes nothing.
export const outboundEventsTable = pgTable('outbound_events', {
  lobEventID: text('lob_event_id').primaryKey(),
  requestID: text('request_id').notNull().references(() => requestsTable.id),
  accountID: text('account_id').notNull().references(() => accountsTable.id),
  mode: text('mode').notNull(),
  type: text('type').notNull(),
  occurredAt: timestamp('occurred_at', timestamps).notNull(),
}, (t) => [
  index('outbound_events_request_idx').on(t.requestID, t.occurredAt),
  check('outbound_events_mode', sql`${t.mode} in ('test', 'live')`),
  check('outbound_events_type', sql`${t.type} like 'letter.%'`),
]);

export const outboundEventsClassified = classifyTable(outboundEventsTable, {
  lobEventID: { classification: 'internal' },
  requestID: { classification: 'internal' },
  accountID: { classification: 'internal' },
  mode: { classification: 'internal' },
  type: { classification: 'confidential' },
  occurredAt: { classification: 'confidential' },
});
