import type { requestsTable } from '@/requests/requests-schema';
import { BRANDING_STYLES, DELIVERY_METHODS, ORIGINAL_DISPOSITIONS, REQUEST_OUTCOMES, REQUEST_STATUS_DETAILS, REQUEST_STATUSES, type RequestStatus } from '@/requests/requests-shared';
import type { Rng } from '@/seed/create-rng';
import { pickFakeAddress } from '@/seed/fake-people';
import { generateOpaqueText, generateTypedID } from '@/seed/generate-random-text';
import { daysAfterSeed } from '@/seed/seed-instant';
import { DAY } from '@/clock/clock-contract';

export type RequestRow = typeof requestsTable.$inferInsert & { readonly id: string; readonly status: RequestStatus };

// Statuses whose signer and PDF links may be live (signer-functions.sql has the rule).
const LINKED_STATUSES: readonly RequestStatus[] = ['awaiting_signer', 'processing', 'requires_action'];

function pickDetail(status: RequestStatus, rng: Rng): string | null {
  const details: readonly string[] = REQUEST_STATUS_DETAILS[status];
  return details.length === 0 ? null : rng.pick(details);
}

function pickOptions(rng: Rng) {
  const disposition = rng.pick(ORIGINAL_DISPOSITIONS);
  const hold = disposition === 'hold';
  return {
    delivery: rng.chance(0.6) ? 'link' : rng.pick(DELIVERY_METHODS),
    branding: rng.pick(BRANDING_STYLES),
    attestation: rng.chance(0.15),
    disposition,
    holdDays: hold ? rng.integer(30, 2555) : null,
    scanRetentionDays: rng.pick([30, 90, 365, 365, 2555]),
    keepEnvelopeImage: rng.chance(0.1),
  };
}

function pickTimeline(status: RequestStatus, rng: Rng) {
  return {
    receivedAt: status === 'processing' || status === 'completed' ? daysAfterSeed(-rng.integer(0, 3)) : null,
    completedAt: status === 'completed' ? daysAfterSeed(0) : null,
    canceledAt: status === 'canceled' ? daysAfterSeed(0) : null,
  };
}

// A request at any public status (or the one asked for), with sealed
// fields and HMACs as opaque stand-ins. Links exist only where the status
// allows them. Scenarios that open or resolve them seal real values.
export function generateRequest(overrides: Partial<RequestRow> & { readonly accountID: string }, rng: Rng): RequestRow {
  const status = overrides.status ?? rng.pick(REQUEST_STATUSES);
  const createdAt = daysAfterSeed(-rng.integer(0, 20));
  const linked = LINKED_STATUSES.includes(status);
  const mailed = rng.chance(0.4);
  const row: RequestRow = {
    id: generateTypedID(rng, 'sr'),
    mode: 'test',
    status,
    statusDetail: pickDetail(status, rng),
    outcome: status === 'completed' ? rng.pick(REQUEST_OUTCOMES) : null,
    ...pickOptions(rng),
    legalHold: false,
    fileID: null,
    webhookEndpointID: null,
    pageCount: rng.integer(1, 30),
    stampedObjectKey: `stamped/${generateOpaqueText(rng, 20)}`,
    stampedLayout: 'whole',
    dataKeyWrapped: generateOpaqueText(rng, 80),
    keyVersion: 1,
    signerTokenHMAC: linked ? generateOpaqueText(rng) : null,
    signerLinkHMAC: linked ? generateOpaqueText(rng) : null,
    pdfTokenHMAC: linked ? generateOpaqueText(rng) : null,
    linksIssuedAt: linked ? createdAt : null,
    signerNameSealed: `v1.${generateOpaqueText(rng, 60)}`,
    signerAddressSealed: mailed ? `v1.${generateOpaqueText(rng, 140)}` : null,
    nameHMAC: generateOpaqueText(rng),
    addressHMAC: mailed ? generateOpaqueText(rng) : null,
    metadataSealed: rng.chance(0.7) ? `v1.${generateOpaqueText(rng, 90)}` : null,
    resultScanFileID: null,
    imbDigits: null,
    letterObjectKey: null,
    mailTrackingID: null,
    apiVersion: '2027-01-15',
    expiresAt: new Date(createdAt.getTime() + rng.integer(7, 180) * DAY),
    ...pickTimeline(status, rng),
    dataDeletedAt: null,
    documentsDeletedAt: null,
    scansDeletedAt: null,
    createdAt,
    updatedAt: createdAt,
    ...overrides,
  };
  return { ...pickPlace(row, rng), ...row };
}

// City and state are drawn after every other field, so the
// other fields keep the values a seed gave them before. Live rows with an
// address only, as the API stores them; an override wins.
function pickPlace(row: RequestRow, rng: Rng): { signerCity: string | null; signerState: string | null } {
  if (row.mode !== 'live' || row.signerAddressSealed == null || row.signerCity !== undefined) return { signerCity: null, signerState: null };
  const place = pickFakeAddress(rng);
  return { signerCity: place.city, signerState: place.state };
}

// A request stamped incrementally: its stamped object is the tail appended to
// its file's original, so it always names a file.
export function generateRequestIncremental(overrides: Partial<RequestRow> & { readonly accountID: string; readonly fileID: string }, rng: Rng): RequestRow {
  return generateRequest({ stampedLayout: 'incremental', ...overrides }, rng);
}

// The caller sent no signer name, as a request the signer prints may.
export function generateRequestWithoutSignerName(overrides: Partial<RequestRow> & { readonly accountID: string }, rng: Rng): RequestRow {
  return generateRequest({ delivery: 'link', signerNameSealed: null, nameHMAC: null, ...overrides }, rng);
}

// After delete_data: no documents, signer fields, metadata, links
// or index HMACs remain. Only canceled or final requests get here.
export function generateRequestWithDeletedData(overrides: Partial<RequestRow> & { readonly accountID: string }, rng: Rng): RequestRow {
  return generateRequest({
    status: rng.pick(['completed', 'canceled', 'expired'] as const),
    stampedObjectKey: null, signerTokenHMAC: null, signerLinkHMAC: null, pdfTokenHMAC: null, linksIssuedAt: null,
    signerNameSealed: null, signerAddressSealed: null, nameHMAC: null, addressHMAC: null, signerCity: null, signerState: null, metadataSealed: null,
    dataDeletedAt: daysAfterSeed(0),
    ...overrides,
  }, rng);
}

// Ended over 90 days ago, so the retention pass has deleted the signer's
// name and address and the PDFs, and the scans past scan_retention_days.
export function generateRequestPastRetention(overrides: Partial<RequestRow> & { readonly accountID: string }, rng: Rng): RequestRow {
  return generateRequest({
    status: 'completed', statusDetail: null, outcome: 'signed', stampedObjectKey: null, signerTokenHMAC: null, signerLinkHMAC: null, pdfTokenHMAC: null,
    linksIssuedAt: null, signerNameSealed: null, signerAddressSealed: null, nameHMAC: null, addressHMAC: null, signerCity: null, signerState: null,
    receivedAt: daysAfterSeed(-400), completedAt: daysAfterSeed(-400), documentsDeletedAt: daysAfterSeed(-310), scansDeletedAt: daysAfterSeed(-35),
    scanRetentionDays: 365, ...overrides,
  }, rng);
}

// A mailed test request whose letter the fake mail provider
// stored: the sealed letter's object key and its fake tracking ID.
export function generateRequestInMail(overrides: Partial<RequestRow> & { readonly accountID: string }, rng: Rng): RequestRow {
  const id = overrides.id ?? generateTypedID(rng, 'sr');
  return generateRequest({
    id, status: 'awaiting_signer', statusDetail: 'in_mail', delivery: rng.pick(['mail', 'mail_with_return_envelope'] as const),
    signerAddressSealed: `v1.${generateOpaqueText(rng, 140)}`, addressHMAC: generateOpaqueText(rng),
    letterObjectKey: `documents/test/${overrides.accountID}/${id}/letter`, mailTrackingID: `trk_test_${generateOpaqueText(rng, 20)}`,
    ...overrides,
  }, rng);
}

// Done: completed, and its paper disposed of (or a test request, which has
// none), so internally closed.
export function generateClosedRequest(overrides: Partial<RequestRow> & { readonly accountID: string }, rng: Rng): RequestRow {
  return generateRequest({
    status: 'completed', statusDetail: null, signerTokenHMAC: null, signerLinkHMAC: null, pdfTokenHMAC: null, linksIssuedAt: null,
    closedAt: daysAfterSeed(0), ...overrides,
  }, rng);
}
