import { sql } from 'drizzle-orm';
import { check, index, jsonb, pgTable, text, timestamp, uuid } from 'drizzle-orm/pg-core';
import { classifyTable } from '@/database/classification';

const timestamps = { withTimezone: true } as const;

// Security events, written only by app_audit. Rows hold IDs only.
// Append-only: no role may update a row, and only pfp_purge deletes rows
// past retention (7 years; the purge job is not built yet).
export const auditEventsTable = pgTable('audit_events', {
  id: uuid('id').primaryKey().defaultRandom(),
  actorKind: text('actor_kind').notNull(),
  // The API key's, account user's or staff member's ID for those actor
  // kinds; null for admin_dev, admin (the production admin command) and
  // system.
  actorID: text('actor_id'),
  accountID: text('account_id'),
  mode: text('mode'),
  action: text('action').notNull(),
  subjectType: text('subject_type').notNull(),
  subjectID: text('subject_id').notNull(),
  relatedIDs: jsonb('related_ids').notNull().default(sql`'{}'::jsonb`),
  at: timestamp('at', timestamps).notNull(),
}, (t) => [
  index('audit_events_at_idx').on(t.at),
  index('audit_events_action_idx').on(t.action, t.at),
  check('audit_events_actor_kind', sql`${t.actorKind} in ('api_key', 'account_user', 'staff', 'admin_dev', 'admin', 'system')`),
  check('audit_events_action_code', sql`${t.action} ~ '^AUDIT_[A-Z0-9_]+$'`),
  check('audit_events_mode', sql`${t.mode} is null or ${t.mode} in ('test', 'live')`),
]);

export const auditEventsClassified = classifyTable(auditEventsTable, {
  id: { classification: 'internal' },
  actorKind: { classification: 'internal' },
  actorID: { classification: 'internal' },
  accountID: { classification: 'internal' },
  mode: { classification: 'internal' },
  action: { classification: 'internal' },
  subjectType: { classification: 'internal' },
  subjectID: { classification: 'internal' },
  relatedIDs: { classification: 'internal' },
  at: { classification: 'internal' },
});
