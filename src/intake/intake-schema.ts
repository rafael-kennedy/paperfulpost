import { sql } from 'drizzle-orm';
import { check, integer, jsonb, pgTable, primaryKey, text, timestamp } from 'drizzle-orm/pg-core';
import { classifyTable } from '@/database/classification';
import { requestsTable } from '@/requests/requests-schema';

const timestamps = { withTimezone: true } as const;

// One uploaded return: a scanned PDF or a set of photos (plan 0002, unit
// 5p, Intake sequence). It arrives before anything is matched, so it has
// no account: its files are sealed under a key of its own (data_key_wrapped)
// and stored in R2 under the keys in sources. Unit 5p's dev intake takes
// test-mode codes only (mode is always test); plan B's staff intake adds
// live mode and the Split step. Closing the intake drops its key, so the
// stored scan is unreadable from then on, and the Worker removes the
// objects.
export const intakesTable = pgTable('intakes', {
  id: text('id').primaryKey(),
  mode: text('mode').notNull().default('test'),
  state: text('state').notNull().default('open'),
  // Fixed by the first matched page; every later page must match it.
  requestID: text('request_id').references(() => requestsTable.id),
  dataKeyWrapped: text('data_key_wrapped'),
  keyVersion: integer('key_version').notNull().default(1),
  // [{ "object_key", "kind": "pdf" | "jpeg" | "png", "pages" }], in upload order.
  sources: jsonb('sources').notNull(),
  scanPageCount: integer('scan_page_count').notNull(),
  createdAt: timestamp('created_at', timestamps).notNull().defaultNow(),
  closedAt: timestamp('closed_at', timestamps),
}, (t) => [
  check('intakes_id_prefix', sql`${t.id} like 'itk\\_%'`),
  check('intakes_mode', sql`${t.mode} = 'test'`),
  check('intakes_state', sql`${t.state} in ('open', 'completed', 'missing_page', 'discarded')`),
  check('intakes_scan_pages', sql`${t.scanPageCount} between 1 and 50`),
  // An open intake holds its key; a closed one has dropped it.
  check('intakes_closed', sql`(${t.state} = 'open') = (${t.closedAt} is null) and (${t.state} = 'open') = (${t.dataKeyWrapped} is not null)`),
]);

export const intakesClassified = classifyTable(intakesTable, {
  id: { classification: 'internal' },
  mode: { classification: 'internal' },
  state: { classification: 'internal' },
  requestID: { classification: 'internal' },
  dataKeyWrapped: { classification: 'restricted' },
  keyVersion: { classification: 'internal' },
  // Object keys and file kinds; the objects themselves are restricted.
  sources: { classification: 'internal' },
  scanPageCount: { classification: 'internal' },
  createdAt: { classification: 'internal' },
  closedAt: { classification: 'internal' },
});

// One matched scan page: which page of which request it is, and how it
// was matched (qr from a decoded crop, manual_code from a typed hint).
export const intakePagesTable = pgTable('intake_pages', {
  intakeID: text('intake_id').notNull().references(() => intakesTable.id),
  scanPage: integer('scan_page').notNull(),
  requestID: text('request_id').notNull().references(() => requestsTable.id),
  page: integer('page').notNull(),
  matchMethod: text('match_method').notNull(),
  // SHA-256 of the decoded crop, for the record; null for a typed hint.
  cropSHA256: text('crop_sha256'),
  createdAt: timestamp('created_at', timestamps).notNull().defaultNow(),
}, (t) => [
  primaryKey({ columns: [t.intakeID, t.scanPage] }),
  check('intake_pages_scan_page', sql`${t.scanPage} between 1 and 50`),
  check('intake_pages_page', sql`${t.page} >= 1`),
  check('intake_pages_method', sql`(${t.matchMethod} = 'qr' and ${t.cropSHA256} is not null) or (${t.matchMethod} = 'manual_code' and ${t.cropSHA256} is null)`),
]);

export const intakePagesClassified = classifyTable(intakePagesTable, {
  intakeID: { classification: 'internal' },
  scanPage: { classification: 'internal' },
  requestID: { classification: 'internal' },
  page: { classification: 'internal' },
  matchMethod: { classification: 'internal' },
  cropSHA256: { classification: 'internal' },
  createdAt: { classification: 'internal' },
});
