import { sql } from 'drizzle-orm';
import { boolean, char, check, index, integer, pgTable, real, text, timestamp, uniqueIndex, uuid } from 'drizzle-orm/pg-core';
import { classifyTable } from '@/database/classification';
import { accountsTable } from '@/accounts/accounts-schema';
import { filesTable } from '@/files/files-schema';
import { staffTable } from '@/staff/staff-schema';
import { webhookEndpointsTable } from '@/webhooks/webhooks-schema';

const timestamps = { withTimezone: true } as const;

// A signature request. Personal data (signer name and address, metadata) is
// stored sealed under the request's data key, which the vault alone can
// unwrap. The address's city and state are also kept in plain
// columns for franchise planning, erased with the rest by
// delete_data. Links are stored only as token HMACs.
export const requestsTable = pgTable('requests', {
  id: text('id').primaryKey(),
  accountID: text('account_id').notNull().references(() => accountsTable.id),
  mode: text('mode').notNull(),
  status: text('status').notNull(),
  statusDetail: text('status_detail'),
  outcome: text('outcome'),
  delivery: text('delivery').notNull().default('link'),
  branding: text('branding').notNull().default('standard'),
  attestation: boolean('attestation').notNull().default(false),
  disposition: text('disposition').notNull().default('destroy'),
  holdDays: integer('hold_days'),
  scanRetentionDays: integer('scan_retention_days').notNull().default(365),
  keepEnvelopeImage: boolean('keep_envelope_image').notNull().default(false),
  legalHold: boolean('legal_hold').notNull().default(false),
  fileID: text('file_id').references(() => filesTable.id),
  webhookEndpointID: text('webhook_endpoint_id').references(() => webhookEndpointsTable.id),
  pageCount: integer('page_count').notNull(),
  stampedObjectKey: text('stamped_object_key'),
  // whole: the stamped object is the whole stamped PDF. incremental: it is
  // the tail appended to the file's original, which the files Worker
  // serves first.
  stampedLayout: text('stamped_layout').notNull().default('whole'),
  dataKeyWrapped: text('data_key_wrapped').notNull(),
  keyVersion: integer('key_version').notNull().default(1),
  signerTokenHMAC: text('signer_token_hmac'),
  // The HMAC of the signer URL's random path ID, issued and rotated with
  // the tokens: the page's frame origins are found by
  // it, so a request ID alone reveals nothing.
  signerLinkHMAC: text('signer_link_hmac'),
  pdfTokenHMAC: text('pdf_token_hmac'),
  // When the current signer and PDF links were issued. A test-mode link
  // lives 24 hours from created_at, not from here, so rotation cannot
  // extend it.
  linksIssuedAt: timestamp('links_issued_at', timestamps),
  signerNameSealed: text('signer_name_sealed'),
  signerAddressSealed: text('signer_address_sealed'),
  nameHMAC: text('name_hmac'),
  addressHMAC: text('address_hmac'),
  // The signer address's city (trimmed, as given) and state, plain so the
  // owner can count requests by place. Live requests with an
  // address only; never filled from coordinates, never in a response.
  signerCity: text('signer_city'),
  signerState: char('signer_state', { length: 2 }),
  metadataSealed: text('metadata_sealed'),
  resultScanFileID: text('result_scan_file_id').references(() => filesTable.id),
  // The mailed letter (the fake provider's in test mode, a real
  // provider's later): the stamped PDF with its cover sheet, sealed under the request
  // key as kind letter, and the tracking ID the provider gave. delete_data
  // removes the object like the stamped PDF.
  letterObjectKey: text('letter_object_key'),
  mailTrackingID: text('mail_tracking_id'),
  // The digits of the Intelligent Mail barcode printed on the cover sheet;
  // IV-MTR names the returned envelope by them.
  imbDigits: text('imb_digits'),
  apiVersion: text('api_version').notNull(),
  expiresAt: timestamp('expires_at', timestamps).notNull(),
  receivedAt: timestamp('received_at', timestamps),
  completedAt: timestamp('completed_at', timestamps),
  canceledAt: timestamp('canceled_at', timestamps),
  dataDeletedAt: timestamp('data_deleted_at', timestamps),
  // Internal: the request is done, its outcome set and its paper disposed
  // of (filed for a hold, shredded or released). Its receipt is built here,
  // and its 7-year retention counts from here.
  closedAt: timestamp('closed_at', timestamps),
  // Set by the retention pass: the signer's name and address and the
  // caller's PDFs went 90 days after the outcome (30 in test mode), and the
  // scans at scan_retention_days. data_deleted_at covers both.
  documentsDeletedAt: timestamp('documents_deleted_at', timestamps),
  scansDeletedAt: timestamp('scans_deleted_at', timestamps),
  createdAt: timestamp('created_at', timestamps).notNull().defaultNow(),
  updatedAt: timestamp('updated_at', timestamps).notNull().defaultNow(),
}, (t) => [
  index('requests_account_idx').on(t.accountID, t.mode, t.createdAt, t.id),
  uniqueIndex('requests_signer_token_unique').on(t.signerTokenHMAC),
  uniqueIndex('requests_signer_link_unique').on(t.signerLinkHMAC),
  // A file belongs to one request (api.md: kept until its request is
  // closed), so deleting one request's data never removes another's PDF.
  uniqueIndex('requests_file_unique').on(t.fileID).where(sql`${t.fileID} is not null`),
  uniqueIndex('requests_pdf_token_unique').on(t.pdfTokenHMAC),
  check('requests_mode', sql`${t.mode} in ('test', 'live')`),
  check('requests_id_prefix', sql`${t.id} like 'sr\\_%'`),
  check('requests_status_detail', sql`(${t.status}, coalesce(${t.statusDetail}, '')) in (
    ('awaiting_signer', 'printing'), ('awaiting_signer', 'in_mail'), ('awaiting_signer', 'delivered'), ('awaiting_signer', 'return_in_mail'),
    ('processing', 'received'), ('processing', 'checking'), ('processing', 'attesting'),
    ('requires_action', 'content_mismatch'), ('requires_action', 'missing_page'), ('requires_action', 'blank_field'),
    ('requires_action', 'undeliverable'), ('requires_action', 'unreadable'),
    ('completed', ''), ('expired', ''),
    ('canceled', 'by_caller'), ('canceled', 'by_staff'), ('canceled', 'lob_failure'), ('canceled', 'account_closed'))`),
  // The target of the composite foreign keys that hold a child row to its
  // request's account and mode.
  uniqueIndex('requests_owner_unique').on(t.id, t.accountID, t.mode),
  // completed always fills the outcome, and only completed has one.
  check('requests_outcome', sql`(${t.status} = 'completed') = (${t.outcome} is not null)
    and (${t.outcome} is null or ${t.outcome} in ('signed', 'refused', 'rejected'))`),
  check('requests_delivery', sql`${t.delivery} in ('link', 'mail', 'mail_with_return_envelope', 'email')`),
  check('requests_branding', sql`${t.branding} in ('standard', 'unbranded')`),
  check('requests_disposition', sql`(${t.disposition} = 'destroy' and ${t.holdDays} is null)
    or (${t.disposition} = 'hold' and ${t.holdDays} between 30 and 2555)`),
  check('requests_closed', sql`${t.closedAt} is null or ${t.status} = 'completed'`),
  check('requests_scan_retention', sql`${t.scanRetentionDays} between 30 and 2555`),
  check('requests_stamped_layout', sql`${t.stampedLayout} = 'whole' or (${t.stampedLayout} = 'incremental' and ${t.fileID} is not null)`),
  check('requests_page_count', sql`${t.pageCount} between 1 and 30`),
  check('requests_imb', sql`${t.imbDigits} is null or (${t.mode} = 'live' and ${t.imbDigits} ~ '^[0-9]{20,31}$')`),
  // Only a mailed request has a letter or a tracking ID.
  check('requests_letter', sql`(${t.letterObjectKey} is null and ${t.mailTrackingID} is null) or ${t.delivery} in ('mail', 'mail_with_return_envelope')`),
  // Deleted data leaves no personal data, no links and no index HMACs.
  // stamped_object_key may outlive it until the object is removed;
  // with pdf_token_hmac gone nothing serves it meanwhile.
  check('requests_deleted_data', sql`${t.dataDeletedAt} is null or (
    ${t.signerNameSealed} is null and ${t.signerAddressSealed} is null and ${t.metadataSealed} is null
    and ${t.nameHMAC} is null and ${t.addressHMAC} is null and ${t.signerTokenHMAC} is null
    and ${t.signerLinkHMAC} is null and ${t.pdfTokenHMAC} is null
    and ${t.signerCity} is null and ${t.signerState} is null)`),
  check('requests_deleted_documents', sql`${t.documentsDeletedAt} is null or (
    ${t.signerNameSealed} is null and ${t.signerAddressSealed} is null and ${t.nameHMAC} is null and ${t.addressHMAC} is null
    and ${t.signerCity} is null and ${t.signerState} is null)`),
]);

export const requestsClassified = classifyTable(requestsTable, {
  id: { classification: 'internal' },
  accountID: { classification: 'internal' },
  mode: { classification: 'internal' },
  status: { classification: 'internal' },
  statusDetail: { classification: 'internal' },
  outcome: { classification: 'internal' },
  delivery: { classification: 'internal' },
  branding: { classification: 'internal' },
  attestation: { classification: 'internal' },
  disposition: { classification: 'internal' },
  holdDays: { classification: 'internal' },
  scanRetentionDays: { classification: 'internal' },
  keepEnvelopeImage: { classification: 'internal' },
  legalHold: { classification: 'internal' },
  fileID: { classification: 'internal' },
  webhookEndpointID: { classification: 'internal' },
  pageCount: { classification: 'internal' },
  stampedObjectKey: { classification: 'internal' },
  stampedLayout: { classification: 'internal' },
  dataKeyWrapped: { classification: 'restricted' },
  keyVersion: { classification: 'internal' },
  signerTokenHMAC: { classification: 'restricted' },
  signerLinkHMAC: { classification: 'restricted' },
  pdfTokenHMAC: { classification: 'restricted' },
  linksIssuedAt: { classification: 'internal' },
  signerNameSealed: { classification: 'confidential' },
  signerAddressSealed: { classification: 'confidential' },
  nameHMAC: { classification: 'internal' },
  addressHMAC: { classification: 'internal' },
  signerCity: { classification: 'confidential' },
  signerState: { classification: 'confidential' },
  metadataSealed: { classification: 'confidential' },
  resultScanFileID: { classification: 'internal' },
  letterObjectKey: { classification: 'internal' },
  mailTrackingID: { classification: 'internal' },
  imbDigits: { classification: 'internal' },
  apiVersion: { classification: 'internal' },
  expiresAt: { classification: 'internal' },
  receivedAt: { classification: 'internal' },
  completedAt: { classification: 'internal' },
  canceledAt: { classification: 'internal' },
  dataDeletedAt: { classification: 'internal' },
  closedAt: { classification: 'internal' },
  documentsDeletedAt: { classification: 'internal' },
  scansDeletedAt: { classification: 'internal' },
  createdAt: { classification: 'internal' },
  updatedAt: { classification: 'internal' },
});

// Where the signer signs. source
// says how the caller placed it; x, y, width and height are the resolved
// rectangle in PDF points from the page's lower left corner.
export const signatureFieldsTable = pgTable('signature_fields', {
  id: uuid('id').primaryKey().defaultRandom(),
  requestID: text('request_id').notNull().references(() => requestsTable.id),
  accountID: text('account_id').notNull().references(() => accountsTable.id),
  mode: text('mode').notNull(),
  position: integer('position').notNull(),
  source: text('source').notNull(),
  kind: text('kind').notNull().default('sign'),
  label: text('label'),
  anchorText: text('anchor_text'),
  page: integer('page').notNull(),
  x: real('x').notNull(),
  y: real('y').notNull(),
  width: real('width').notNull(),
  height: real('height').notNull(),
  // Filled at the verifier's field check: signed, blank, unclear or
  // alternative_method (a stamp, a mark, an assistive device).
  result: text('result'),
  checkedBy: text('checked_by').references(() => staffTable.id),
  // Set by delete_data, which clears label and anchor_text.
  dataDeletedAt: timestamp('data_deleted_at', timestamps),
  createdAt: timestamp('created_at', timestamps).notNull().defaultNow(),
}, (t) => [
  uniqueIndex('signature_fields_position_unique').on(t.requestID, t.position),
  check('signature_fields_mode', sql`${t.mode} in ('test', 'live')`),
  check('signature_fields_source', sql`${t.source} in ('tag', 'anchor', 'rect', 'appended')`),
  check('signature_fields_kind', sql`${t.kind} in ('sign', 'date')`),
  check('signature_fields_anchor', sql`case when ${t.source} = 'anchor' then ${t.anchorText} is not null or ${t.dataDeletedAt} is not null else ${t.anchorText} is null end`),
  check('signature_fields_deleted_data', sql`${t.dataDeletedAt} is null or (${t.label} is null and ${t.anchorText} is null)`),
  check('signature_fields_rect', sql`${t.page} >= 1 and ${t.width} > 0 and ${t.height} > 0 and ${t.x} >= 0 and ${t.y} >= 0`),
  check('signature_fields_result', sql`${t.result} is null or ${t.result} in ('signed', 'blank', 'unclear', 'alternative_method')`),
  check('signature_fields_checked', sql`(${t.result} is null) = (${t.checkedBy} is null)`),
]);

export const signatureFieldsClassified = classifyTable(signatureFieldsTable, {
  id: { classification: 'internal' },
  requestID: { classification: 'internal' },
  accountID: { classification: 'internal' },
  mode: { classification: 'internal' },
  position: { classification: 'internal' },
  source: { classification: 'internal' },
  kind: { classification: 'internal' },
  // Caller-chosen text from the document; may name a person.
  label: { classification: 'confidential' },
  anchorText: { classification: 'confidential' },
  page: { classification: 'internal' },
  x: { classification: 'internal' },
  y: { classification: 'internal' },
  width: { classification: 'internal' },
  height: { classification: 'internal' },
  result: { classification: 'internal' },
  checkedBy: { classification: 'internal' },
  dataDeletedAt: { classification: 'internal' },
  createdAt: { classification: 'internal' },
});

// One per stamped page. The printed code is a bearer value for intake, so
// only keyed HMACs of it and of its typed hint are stored.
export const pageCodesTable = pgTable('page_codes', {
  codeHMAC: text('code_hmac').primaryKey(),
  requestID: text('request_id').notNull().references(() => requestsTable.id),
  accountID: text('account_id').notNull().references(() => accountsTable.id),
  mode: text('mode').notNull(),
  page: integer('page').notNull(),
  hintHMAC: text('hint_hmac').notNull(),
  // Where the pdf Worker drew the caller's page on its stamped page, as
  // [a b c d e f] from the field coordinates (displayed space) to the
  // stamped page's: identity, or 96% when no corner was free.
  stampMatrix: real('stamp_matrix').array().notNull().default(sql`'{1,0,0,1,0,0}'`),
  createdAt: timestamp('created_at', timestamps).notNull().defaultNow(),
}, (t) => [
  uniqueIndex('page_codes_page_unique').on(t.requestID, t.page),
  check('page_codes_stamp_matrix', sql`array_length(${t.stampMatrix}, 1) = 6`),
  check('page_codes_mode', sql`${t.mode} in ('test', 'live')`),
  check('page_codes_page', sql`${t.page} >= 1`),
]);

export const pageCodesClassified = classifyTable(pageCodesTable, {
  codeHMAC: { classification: 'restricted' },
  requestID: { classification: 'internal' },
  accountID: { classification: 'internal' },
  mode: { classification: 'internal' },
  page: { classification: 'internal' },
  hintHMAC: { classification: 'restricted' },
  stampMatrix: { classification: 'internal' },
  createdAt: { classification: 'internal' },
});

// Top-level string metadata, as HMAC(account index key,
// JSON.stringify(["metadata", key, value])) computed by the vault.
// List filters match here, never on ciphertext.
export const metadataIndexTable = pgTable('metadata_index', {
  id: uuid('id').primaryKey().defaultRandom(),
  requestID: text('request_id').notNull().references(() => requestsTable.id),
  accountID: text('account_id').notNull().references(() => accountsTable.id),
  mode: text('mode').notNull(),
  entryHMAC: text('entry_hmac').notNull(),
}, (t) => [
  uniqueIndex('metadata_index_entry_unique').on(t.requestID, t.entryHMAC),
  index('metadata_index_lookup_idx').on(t.accountID, t.mode, t.entryHMAC),
  check('metadata_index_mode', sql`${t.mode} in ('test', 'live')`),
]);

export const metadataIndexClassified = classifyTable(metadataIndexTable, {
  id: { classification: 'internal' },
  requestID: { classification: 'internal' },
  accountID: { classification: 'internal' },
  mode: { classification: 'internal' },
  entryHMAC: { classification: 'internal' },
});
