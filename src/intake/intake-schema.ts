import { sql } from 'drizzle-orm';
import { boolean, check, date, foreignKey, integer, jsonb, pgTable, primaryKey, text, timestamp, uniqueIndex, uuid } from 'drizzle-orm/pg-core';
import { accountsTable } from '@/accounts/accounts-schema';
import { classifyTable } from '@/database/classification';
import { filesTable } from '@/files/files-schema';
import { requestsTable } from '@/requests/requests-schema';
import { staffTable } from '@/staff/staff-schema';

const timestamps = { withTimezone: true } as const;

// One returned envelope: its envelope image and its contents, uploaded by
// the staff member who opened it. It arrives before anything is matched and
// may hold pages of several requests, accounts and modes, so it has no
// account and no mode: its files are sealed under a key of its own
// (data_key_wrapped). The contents (sources) are deleted once the split
// has made one derived scan per request (upload_delete_due); the envelope
// image stays on its own clock, so the key stays while either remains.
// The task is the intake: assigned_to holds the one staff member working
// it, and each staff member holds at most one open claim.
export const intakesTable = pgTable('intakes', {
  id: text('id').primaryKey(),
  state: text('state').notNull().default('open'),
  dataKeyWrapped: text('data_key_wrapped'),
  keyVersion: integer('key_version').notNull().default(1),
  // [{ "object_key", "kind": "pdf" | "jpeg" | "png", "pages" }], in upload
  // order; empty once the upload is deleted.
  sources: jsonb('sources').notNull(),
  scanPageCount: integer('scan_page_count').notNull(),
  envelopeObjectKey: text('envelope_object_key'),
  postmarkDate: date('postmark_date', { mode: 'string' }),
  receivedBy: text('received_by').references(() => staffTable.id),
  assignedTo: text('assigned_to').references(() => staffTable.id),
  assignedAt: timestamp('assigned_at', timestamps),
  // Set when the scan is submitted, matching done.
  scannedAt: timestamp('scanned_at', timestamps),
  // Set when the upload is to be deleted (the split, or delete_data
  // reaching an intake not split yet); cleared once it is gone.
  uploadDeleteDue: timestamp('upload_delete_due', timestamps),
  createdAt: timestamp('created_at', timestamps).notNull().defaultNow(),
  closedAt: timestamp('closed_at', timestamps),
}, (t) => [
  uniqueIndex('intakes_one_claim_each').on(t.assignedTo).where(sql`${t.assignedTo} is not null`),
  check('intakes_id_prefix', sql`${t.id} like 'itk\\_%'`),
  check('intakes_state', sql`${t.state} in ('open', 'split', 'unmatched', 'completed', 'missing_page', 'discarded')`),
  check('intakes_scan_pages', sql`${t.scanPageCount} between 1 and 50`),
  check('intakes_closed', sql`(${t.state} in ('completed', 'missing_page', 'discarded')) = (${t.closedAt} is not null)`),
  // The key goes only once nothing sealed under it is stored.
  check('intakes_key_held', sql`${t.dataKeyWrapped} is not null or (${t.envelopeObjectKey} is null and ${t.sources} = '[]'::jsonb)`),
  check('intakes_claim', sql`(${t.assignedTo} is null) = (${t.assignedAt} is null) and (${t.closedAt} is null or ${t.assignedTo} is null)`),
]);

export const intakesClassified = classifyTable(intakesTable, {
  id: { classification: 'internal' },
  state: { classification: 'internal' },
  dataKeyWrapped: { classification: 'restricted' },
  keyVersion: { classification: 'internal' },
  // Object keys and file kinds; the objects themselves are restricted.
  sources: { classification: 'internal' },
  scanPageCount: { classification: 'internal' },
  envelopeObjectKey: { classification: 'internal' },
  postmarkDate: { classification: 'internal' },
  receivedBy: { classification: 'internal' },
  assignedTo: { classification: 'internal' },
  assignedAt: { classification: 'internal' },
  scannedAt: { classification: 'internal' },
  uploadDeleteDue: { classification: 'internal' },
  createdAt: { classification: 'internal' },
  closedAt: { classification: 'internal' },
});

// One matched scan page: which page of which request it is, and how it
// was matched (qr from a decoded crop, manual_code from a typed hint). A
// test-mode code's page is only logged and shredded (test_page); a page
// already in an earlier envelope is a duplicate, kept as a scan only. The
// split puts every other page in its request's derived scan.
export const intakePagesTable = pgTable('intake_pages', {
  intakeID: text('intake_id').notNull().references(() => intakesTable.id),
  scanPage: integer('scan_page').notNull(),
  requestID: text('request_id').notNull().references(() => requestsTable.id),
  page: integer('page').notNull(),
  matchMethod: text('match_method').notNull(),
  derivedScanFileID: text('derived_scan_file_id').references(() => filesTable.id),
  duplicate: boolean('duplicate').notNull().default(false),
  testPage: boolean('test_page').notNull().default(false),
  // When its paper is due for the shred list.
  shredDue: timestamp('shred_due', timestamps),
  // When staff filed or shredded this page's paper.
  disposedAt: timestamp('disposed_at', timestamps),
  createdAt: timestamp('created_at', timestamps).notNull().defaultNow(),
}, (t) => [
  primaryKey({ columns: [t.intakeID, t.scanPage] }),
  check('intake_pages_scan_page', sql`${t.scanPage} between 1 and 50`),
  check('intake_pages_page', sql`${t.page} >= 1`),
  check('intake_pages_kind', sql`not (${t.duplicate} and ${t.testPage}) and (${t.testPage} = false or ${t.derivedScanFileID} is null)`),
  check('intake_pages_method', sql`${t.matchMethod} in ('qr', 'manual_code')`),
]);

export const intakePagesClassified = classifyTable(intakePagesTable, {
  intakeID: { classification: 'internal' },
  scanPage: { classification: 'internal' },
  requestID: { classification: 'internal' },
  page: { classification: 'internal' },
  matchMethod: { classification: 'internal' },
  derivedScanFileID: { classification: 'internal' },
  duplicate: { classification: 'internal' },
  testPage: { classification: 'internal' },
  shredDue: { classification: 'internal' },
  disposedAt: { classification: 'internal' },
  createdAt: { classification: 'internal' },
});

// The answer staff gave for the pages one envelope brought of one request:
// signed, one problem (blank_field names the blank fields' positions), or
// refused. A changed answer replaces it; the request's custody chain keeps
// each one, custody_seq naming the entry of the current one.
export const intakeReviewsTable = pgTable('intake_reviews', {
  intakeID: text('intake_id').notNull().references(() => intakesTable.id),
  requestID: text('request_id').notNull().references(() => requestsTable.id),
  answer: text('answer').notNull(),
  blankFields: integer('blank_fields').array().notNull(),
  custodySeq: integer('custody_seq').notNull(),
  reviewedBy: text('reviewed_by').notNull().references(() => staffTable.id),
  reviewedAt: timestamp('reviewed_at', timestamps).notNull(),
}, (t) => [
  primaryKey({ columns: [t.intakeID, t.requestID] }),
  check('intake_reviews_answer', sql`${t.answer} in ('signed', 'blank_field', 'content_mismatch', 'unreadable', 'refused')`),
  check('intake_reviews_blank_fields', sql`(${t.answer} = 'blank_field') = (cardinality(${t.blankFields}) > 0)`),
]);

export const intakeReviewsClassified = classifyTable(intakeReviewsTable, {
  intakeID: { classification: 'internal' },
  requestID: { classification: 'internal' },
  answer: { classification: 'internal' },
  blankFields: { classification: 'internal' },
  custodySeq: { classification: 'internal' },
  reviewedBy: { classification: 'internal' },
  reviewedAt: { classification: 'internal' },
});

// The look at the ink of a request that ordered it: one finding. One per
// request, since the outcome it concludes is final.
export const attestationsTable = pgTable('attestations', {
  id: uuid('id').primaryKey().defaultRandom(),
  requestID: text('request_id').notNull(),
  accountID: text('account_id').notNull().references(() => accountsTable.id),
  mode: text('mode').notNull(),
  intakeID: text('intake_id').notNull().references(() => intakesTable.id),
  staffID: text('staff_id').notNull().references(() => staffTable.id),
  outcome: text('outcome').notNull(),
  attestedAt: timestamp('attested_at', timestamps).notNull(),
}, (t) => [
  uniqueIndex('attestations_request_unique').on(t.requestID),
  foreignKey({ name: 'attestations_request_owner_fk', columns: [t.requestID, t.accountID, t.mode], foreignColumns: [requestsTable.id, requestsTable.accountID, requestsTable.mode] }),
  check('attestations_mode', sql`${t.mode} in ('test', 'live')`),
  check('attestations_outcome', sql`${t.outcome} in ('no_sign_of_printing', 'printed', 'alternative_method')`),
]);

export const attestationsClassified = classifyTable(attestationsTable, {
  id: { classification: 'internal' },
  requestID: { classification: 'internal' },
  accountID: { classification: 'internal' },
  mode: { classification: 'internal' },
  intakeID: { classification: 'internal' },
  staffID: { classification: 'internal' },
  outcome: { classification: 'internal' },
  attestedAt: { classification: 'internal' },
});
