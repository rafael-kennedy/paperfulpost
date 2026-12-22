import { sql } from 'drizzle-orm';
import { boolean, check, date, foreignKey, integer, jsonb, pgTable, primaryKey, text, timestamp, uniqueIndex, uuid } from 'drizzle-orm/pg-core';
import { accountsTable } from '@/accounts/accounts-schema';
import { classifyTable } from '@/database/classification';
import { filesTable } from '@/files/files-schema';
import { requestsTable } from '@/requests/requests-schema';
import { staffTable } from '@/staff/staff-schema';

const timestamps = { withTimezone: true } as const;

// One trip to the PO box: how many envelopes came back, logged by a
// receiver. Each envelope opened from it is an intake naming it, so an
// envelope counted here and never opened shows as a gap.
export const pickupsTable = pgTable('pickups', {
  id: text('id').primaryKey(),
  box: text('box').notNull(),
  pickedUpAt: timestamp('picked_up_at', timestamps).notNull(),
  envelopeCount: integer('envelope_count').notNull(),
  staffID: text('staff_id').notNull().references(() => staffTable.id),
  createdAt: timestamp('created_at', timestamps).notNull().defaultNow(),
}, (t) => [
  check('pickups_id_prefix', sql`${t.id} like 'pku\\_%'`),
  check('pickups_box', sql`length(${t.box}) between 1 and 64`),
  check('pickups_envelope_count', sql`${t.envelopeCount} between 0 and 1000`),
]);

export const pickupsClassified = classifyTable(pickupsTable, {
  id: { classification: 'internal' },
  box: { classification: 'internal' },
  pickedUpAt: { classification: 'internal' },
  envelopeCount: { classification: 'internal' },
  staffID: { classification: 'internal' },
  createdAt: { classification: 'internal' },
});

export const POSTAGE_KINDS = ['stamp', 'meter', 'permit', 'prepaid_label', 'other'] as const;

// One envelope from a pickup: its envelope image and its contents, uploaded
// by the receiver who opened it. It arrives before anything is matched and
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
  pickupID: text('pickup_id').references(() => pickupsTable.id),
  dataKeyWrapped: text('data_key_wrapped'),
  keyVersion: integer('key_version').notNull().default(1),
  // [{ "object_key", "kind": "pdf" | "jpeg" | "png", "pages" }], in upload
  // order; empty once the upload is deleted.
  sources: jsonb('sources').notNull(),
  scanPageCount: integer('scan_page_count').notNull(),
  envelopeObjectKey: text('envelope_object_key'),
  postmarkDate: date('postmark_date', { mode: 'string' }),
  // The postmark's plant line as printed.
  postmarkText: text('postmark_text'),
  postageKind: text('postage_kind'),
  returnAddressSealed: text('return_address_sealed'),
  receivedBy: text('received_by').references(() => staffTable.id),
  assignedTo: text('assigned_to').references(() => staffTable.id),
  assignedAt: timestamp('assigned_at', timestamps),
  // Set when the receiver submits the scan, matching done.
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
  check('intakes_postage_kind', sql`${t.postageKind} is null or ${t.postageKind} in ('stamp', 'meter', 'permit', 'prepaid_label', 'other')`),
  check('intakes_postmark_text', sql`${t.postmarkText} is null or length(${t.postmarkText}) <= 200`),
]);

export const intakesClassified = classifyTable(intakesTable, {
  id: { classification: 'internal' },
  state: { classification: 'internal' },
  pickupID: { classification: 'internal' },
  dataKeyWrapped: { classification: 'restricted' },
  keyVersion: { classification: 'internal' },
  // Object keys and file kinds; the objects themselves are restricted.
  sources: { classification: 'internal' },
  scanPageCount: { classification: 'internal' },
  envelopeObjectKey: { classification: 'internal' },
  postmarkDate: { classification: 'internal' },
  postmarkText: { classification: 'internal' },
  postageKind: { classification: 'internal' },
  returnAddressSealed: { classification: 'confidential' },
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
  // SHA-256 of the decoded crop, for the record; null for a typed hint.
  cropSHA256: text('crop_sha256'),
  derivedScanFileID: text('derived_scan_file_id').references(() => filesTable.id),
  duplicate: boolean('duplicate').notNull().default(false),
  testPage: boolean('test_page').notNull().default(false),
  // When its paper is due for the shred list.
  shredDue: timestamp('shred_due', timestamps),
  // When a custodian filed or shredded this page's paper.
  disposedAt: timestamp('disposed_at', timestamps),
  // The verifier's content check of the page against our stamped page:
  // matches or differs, and who ticked it.
  contentResult: text('content_result'),
  contentCheckedBy: text('content_checked_by').references(() => staffTable.id),
  createdAt: timestamp('created_at', timestamps).notNull().defaultNow(),
}, (t) => [
  primaryKey({ columns: [t.intakeID, t.scanPage] }),
  check('intake_pages_scan_page', sql`${t.scanPage} between 1 and 50`),
  check('intake_pages_page', sql`${t.page} >= 1`),
  check('intake_pages_kind', sql`not (${t.duplicate} and ${t.testPage}) and (${t.testPage} = false or ${t.derivedScanFileID} is null)`),
  check('intake_pages_method', sql`(${t.matchMethod} = 'qr' and ${t.cropSHA256} is not null) or (${t.matchMethod} = 'manual_code' and ${t.cropSHA256} is null)`),
  check('intake_pages_content_result', sql`(${t.contentResult} is null or ${t.contentResult} in ('matches', 'differs'))
    and (${t.contentResult} is null) = (${t.contentCheckedBy} is null)`),
]);

export const intakePagesClassified = classifyTable(intakePagesTable, {
  intakeID: { classification: 'internal' },
  scanPage: { classification: 'internal' },
  requestID: { classification: 'internal' },
  page: { classification: 'internal' },
  matchMethod: { classification: 'internal' },
  cropSHA256: { classification: 'internal' },
  derivedScanFileID: { classification: 'internal' },
  duplicate: { classification: 'internal' },
  testPage: { classification: 'internal' },
  shredDue: { classification: 'internal' },
  disposedAt: { classification: 'internal' },
  contentResult: { classification: 'internal' },
  contentCheckedBy: { classification: 'internal' },
  createdAt: { classification: 'internal' },
});

// The attester's second look at the paper of a request that ordered it:
// the fixed checklist (pen impression, ink on the surface, varying
// pressure, no toner sheen, the original examined) and one of three
// outcomes. One per request, since the outcome it concludes is final.
export const attestationsTable = pgTable('attestations', {
  id: uuid('id').primaryKey().defaultRandom(),
  requestID: text('request_id').notNull(),
  accountID: text('account_id').notNull().references(() => accountsTable.id),
  mode: text('mode').notNull(),
  intakeID: text('intake_id').notNull().references(() => intakesTable.id),
  staffID: text('staff_id').notNull().references(() => staffTable.id),
  // { pen_impression, surface_ink, varying_pressure, no_toner_sheen,
  // examined_original }, each a boolean; examined_original is always true.
  checklist: jsonb('checklist').notNull(),
  outcome: text('outcome').notNull(),
  attestedAt: timestamp('attested_at', timestamps).notNull(),
}, (t) => [
  uniqueIndex('attestations_request_unique').on(t.requestID),
  foreignKey({ name: 'attestations_request_owner_fk', columns: [t.requestID, t.accountID, t.mode], foreignColumns: [requestsTable.id, requestsTable.accountID, requestsTable.mode] }),
  check('attestations_mode', sql`${t.mode} in ('test', 'live')`),
  check('attestations_outcome', sql`${t.outcome} in ('no_sign_of_printing', 'printed', 'alternative_method')`),
  check('attestations_checklist', sql`jsonb_typeof(${t.checklist}) = 'object' and (${t.checklist}->>'examined_original') = 'true'`),
]);

export const attestationsClassified = classifyTable(attestationsTable, {
  id: { classification: 'internal' },
  requestID: { classification: 'internal' },
  accountID: { classification: 'internal' },
  mode: { classification: 'internal' },
  intakeID: { classification: 'internal' },
  staffID: { classification: 'internal' },
  checklist: { classification: 'internal' },
  outcome: { classification: 'internal' },
  attestedAt: { classification: 'internal' },
});
