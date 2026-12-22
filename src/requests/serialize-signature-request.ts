// Reads requests the way the API returns them: every column pfp_app may
// select (never the link token HMACs, which it cannot read), the charged
// lines, the resolved fields, and the metadata opened by the vault.
import { toISO } from '@/clock/clock-contract';
import { asc, inArray, sql, type SQL } from 'drizzle-orm';
import { z } from 'zod';
import { MODES, type Mode } from '@/accounts/accounts-shared';
import { readRequestPrices, type Price } from '@/billing/billing-contract';
import { queryRows, type AppTransaction } from '@/database/database-contract';
import { requestsTable, signatureFieldsTable } from '@/requests/requests-schema';
import {
  ATTESTATION_OUTCOMES, BRANDING_STYLES, DELIVERY_METHODS, isMailedDelivery, ORIGINAL_DISPOSITIONS, REQUEST_OUTCOMES, REQUEST_STATUSES, SIGNATURE_FIELD_KINDS,
  SIGNATURE_FIELD_RESULTS, SIGNATURE_FIELD_SOURCES,
} from '@/requests/requests-shared';
import type { SignatureRequestObject } from '@/requests/signature-request-schemas';
import { RELEASE_STATES } from '@/originals/originals-shared';
import { openMetadataField, type SealingContext, type VaultClient } from '@/vault/vault-contract';

export function toRequestSealing(row: { readonly id: string; readonly accountID: string; readonly mode: Mode; readonly dataKeyWrapped: string; readonly keyVersion: number }): SealingContext {
  return { accountID: row.accountID, mode: row.mode, subjectID: row.id, dataKeyWrapped: row.dataKeyWrapped, keyVersion: row.keyVersion };
}

const requestColumns = {
  id: requestsTable.id, accountID: requestsTable.accountID, mode: requestsTable.mode, status: requestsTable.status,
  statusDetail: requestsTable.statusDetail, outcome: requestsTable.outcome, delivery: requestsTable.delivery, branding: requestsTable.branding,
  attestation: requestsTable.attestation, disposition: requestsTable.disposition, holdDays: requestsTable.holdDays,
  scanRetentionDays: requestsTable.scanRetentionDays, keepEnvelopeImage: requestsTable.keepEnvelopeImage, fileID: requestsTable.fileID,
  webhookEndpointID: requestsTable.webhookEndpointID, pageCount: requestsTable.pageCount, stampedObjectKey: requestsTable.stampedObjectKey,
  dataKeyWrapped: requestsTable.dataKeyWrapped, keyVersion: requestsTable.keyVersion, linksIssuedAt: requestsTable.linksIssuedAt,
  nameHMAC: requestsTable.nameHMAC, addressHMAC: requestsTable.addressHMAC, metadataSealed: requestsTable.metadataSealed,
  resultScanFileID: requestsTable.resultScanFileID, expiresAt: requestsTable.expiresAt, receivedAt: requestsTable.receivedAt,
  dataDeletedAt: requestsTable.dataDeletedAt, createdAt: requestsTable.createdAt, updatedAt: requestsTable.updatedAt,
} as const;

// Enum columns are checked once here, at the database boundary.
const enumsSchema = z.object({
  mode: z.enum(MODES), status: z.enum(REQUEST_STATUSES), outcome: z.enum(REQUEST_OUTCOMES).nullable(), delivery: z.enum(DELIVERY_METHODS),
  branding: z.enum(BRANDING_STYLES), disposition: z.enum(ORIGINAL_DISPOSITIONS),
});

function selectAllRequests(tx: AppTransaction) {
  return tx.select(requestColumns).from(requestsTable);
}
type RawRecord = Awaited<ReturnType<typeof selectAllRequests>>[number];
export type RequestRecord = Omit<RawRecord, keyof z.infer<typeof enumsSchema>> & z.infer<typeof enumsSchema>;

export async function selectRequestRecords(tx: AppTransaction, query: { readonly where: SQL | undefined; readonly orderBy?: SQL[]; readonly limit?: number }): Promise<RequestRecord[]> {
  const base = selectAllRequests(tx).where(query.where).orderBy(...(query.orderBy ?? [asc(requestsTable.createdAt)]));
  const rows = await (query.limit === undefined ? base : base.limit(query.limit));
  return rows.map((row) => ({ ...row, ...enumsSchema.parse(row) }));
}

type FieldObject = SignatureRequestObject['signature_fields'][number];

const fieldEnumsSchema = z.object({ kind: z.enum(SIGNATURE_FIELD_KINDS), source: z.enum(SIGNATURE_FIELD_SOURCES), result: z.enum(SIGNATURE_FIELD_RESULTS).nullable() });

async function readFields(tx: AppTransaction, requestIDs: readonly string[]): Promise<ReadonlyMap<string, FieldObject[]>> {
  if (requestIDs.length === 0) return new Map();
  const rows = await tx.select({
    requestID: signatureFieldsTable.requestID, page: signatureFieldsTable.page, x: signatureFieldsTable.x, y: signatureFieldsTable.y,
    width: signatureFieldsTable.width, height: signatureFieldsTable.height, kind: signatureFieldsTable.kind, source: signatureFieldsTable.source,
    label: signatureFieldsTable.label, result: signatureFieldsTable.result,
  }).from(signatureFieldsTable).where(inArray(signatureFieldsTable.requestID, [...requestIDs])).orderBy(signatureFieldsTable.position);
  const fields = new Map<string, FieldObject[]>();
  for (const row of rows) {
    const field: FieldObject = { page: row.page, x: row.x, y: row.y, width: row.width, height: row.height, ...fieldEnumsSchema.parse(row), label: row.label };
    fields.set(row.requestID, [...(fields.get(row.requestID) ?? []), field]);
  }
  return fields;
}

type TrackingEvent = { readonly type: string; readonly occurred: string };

const outboundRowSchema = z.object({ request_id: z.string(), type: z.string().startsWith('letter.'), occurred_at: z.coerce.date() });

// Lob's tracking events (outbound_events, written by the Lob webhook),
// oldest first, named without Lob's letter. prefix.
async function readOutboundEvents(tx: AppTransaction, requestIDs: readonly string[]): Promise<ReadonlyMap<string, TrackingEvent[]>> {
  if (requestIDs.length === 0) return new Map();
  const rows = await queryRows(tx, sql`select request_id, type, occurred_at from outbound_events
    where request_id in (${sql.join(requestIDs.map((id) => sql`${id}`), sql`, `)}) order by occurred_at, lob_event_id`);
  const events = new Map<string, TrackingEvent[]>();
  for (const raw of rows) {
    const row = outboundRowSchema.parse(raw);
    const event = { type: row.type.slice('letter.'.length), occurred: toISO(row.occurred_at) };
    events.set(row.request_id, [...(events.get(row.request_id) ?? []), event]);
  }
  return events;
}

type AttestationOutcome = (typeof ATTESTATION_OUTCOMES)[number];

const attestationRowSchema = z.object({ request_id: z.string(), outcome: z.enum(ATTESTATION_OUTCOMES) });

// The attester's outcome, for requests that ordered attestation and had it.
async function readAttestations(tx: AppTransaction, requestIDs: readonly string[]): Promise<ReadonlyMap<string, AttestationOutcome>> {
  if (requestIDs.length === 0) return new Map();
  const rows = await queryRows(tx, sql`select request_id, outcome from attestations
    where request_id in (${sql.join(requestIDs.map((id) => sql`${id}`), sql`, `)})`);
  return new Map(rows.map((raw) => {
    const row = attestationRowSchema.parse(raw);
    return [row.request_id, row.outcome];
  }));
}

const receiptRowSchema = z.object({ request_id: z.string(), jws: z.string() });

// The signed receipt of each request that has one (traceability accounts,
// once final).
async function readReceipts(tx: AppTransaction, requestIDs: readonly string[]): Promise<ReadonlyMap<string, string>> {
  if (requestIDs.length === 0) return new Map();
  const rows = await queryRows(tx, sql`select request_id, jws from receipts
    where request_id in (${sql.join(requestIDs.map((id) => sql`${id}`), sql`, `)})`);
  return new Map(rows.map((raw) => {
    const row = receiptRowSchema.parse(raw);
    return [row.request_id, row.jws];
  }));
}

type OriginalObject = NonNullable<SignatureRequestObject['result']>['original'];
type OriginalRecord = Pick<OriginalObject, 'held_until' | 'release'> & { readonly state: Exclude<OriginalObject['state'], 'pending'> };

const originalRowSchema = z.object({
  request_id: z.string(), status: z.enum(['held', 'destroyed', 'released']), hold_until: z.coerce.date().nullable(),
  release_id: z.string().nullable(), release_status: z.enum(RELEASE_STATES).nullable(), tracking_number: z.string().nullable(),
});

// The paper's state once a custodian has it: in a sleeve (until when, for
// a hold), shredded or released, and the release asked for.
async function readOriginals(tx: AppTransaction, requestIDs: readonly string[]): Promise<ReadonlyMap<string, OriginalRecord>> {
  if (requestIDs.length === 0) return new Map();
  const rows = await queryRows(tx, sql`select request_id, status, hold_until, release_id, release_status, tracking_number from originals
    where request_id in (${sql.join(requestIDs.map((id) => sql`${id}`), sql`, `)})`);
  return new Map(rows.map((raw) => {
    const row = originalRowSchema.parse(raw);
    const release = row.release_id === null || row.release_status === null ? null : { id: row.release_id, status: row.release_status, tracking_number: row.tracking_number };
    return [row.request_id, { state: row.status, held_until: row.hold_until === null ? null : toISO(row.hold_until), release }];
  }));
}

export type RequestChildren = {
  readonly prices: ReadonlyMap<string, Price>;
  readonly fields: ReadonlyMap<string, FieldObject[]>;
  readonly outbound: ReadonlyMap<string, TrackingEvent[]>;
  readonly attestations: ReadonlyMap<string, AttestationOutcome>;
  readonly receipts: ReadonlyMap<string, string>;
  readonly originals: ReadonlyMap<string, OriginalRecord>;
};

export async function readRequestChildren(tx: AppTransaction, requestIDs: readonly string[]): Promise<RequestChildren> {
  return {
    prices: await readRequestPrices(tx, requestIDs), fields: await readFields(tx, requestIDs), outbound: await readOutboundEvents(tx, requestIDs),
    attestations: await readAttestations(tx, requestIDs), receipts: await readReceipts(tx, requestIDs), originals: await readOriginals(tx, requestIDs),
  };
}

function buildOriginal(record: RequestRecord, children: RequestChildren): OriginalObject {
  const original = children.originals.get(record.id);
  if (original === undefined) return { disposition: record.disposition, state: 'pending', held_until: null, release: null };
  return { disposition: record.disposition, ...original };
}

function buildResult(record: RequestRecord, children: RequestChildren): SignatureRequestObject['result'] {
  if (record.status !== 'completed' || record.outcome === null) return null;
  return {
    outcome: record.outcome,
    received_at: record.receivedAt === null ? null : toISO(record.receivedAt),
    postmark: null,
    scan: record.resultScanFileID,
    receipt: children.receipts.get(record.id) ?? null,
    original: buildOriginal(record, children),
    attestation: children.attestations.get(record.id) ?? null,
  };
}

export function toPriceObject(price: Price): SignatureRequestObject['price'] {
  return {
    currency: price.currency, total: price.total,
    lines: price.lines.map((line) => ({ code: line.code, quantity: line.quantity, unit_amount: line.unitAmount, amount: line.amount, state: line.state, settles_on: line.settlesOn })),
  };
}

export type IssuedLinks = { readonly signerURL: string; readonly pdfURL: string };

// One request as the API shows it. links are set only by create and
// signer_link, the two responses that carry them (never stored or replayed).
export async function serializeSignatureRequest(vault: VaultClient, record: RequestRecord, extra: { readonly children: RequestChildren; readonly links: IssuedLinks | null }): Promise<SignatureRequestObject> {
  const price = extra.children.prices.get(record.id) ?? { currency: 'usd', total: 0, lines: [] };
  return {
    id: record.id,
    object: 'signature_request',
    livemode: record.mode === 'live',
    created: toISO(record.createdAt),
    updated: toISO(record.updatedAt),
    status: record.status,
    status_detail: record.statusDetail,
    file: record.fileID,
    signer: { name_hmac: record.nameHMAC, address_hmac: record.addressHMAC },
    options: {
      branding: record.branding, delivery: record.delivery, attestation: record.attestation, original: record.disposition,
      hold_days: record.holdDays, scan_retention_days: record.scanRetentionDays, keep_envelope_image: record.keepEnvelopeImage,
    },
    signature_fields: extra.children.fields.get(record.id) ?? [],
    tracking: { outbound: isMailedDelivery(record.delivery) ? { carrier: 'usps', events: extra.children.outbound.get(record.id) ?? [] } : null },
    price: toPriceObject(price),
    result: buildResult(record, extra.children),
    webhook_endpoint: record.webhookEndpointID,
    expires_at: toISO(record.expiresAt),
    data_deleted: record.dataDeletedAt !== null,
    signer_url: extra.links?.signerURL ?? null,
    pdf_url: extra.links?.pdfURL ?? null,
    metadata: await openMetadataField(vault, toRequestSealing(record), record.metadataSealed),
  };
}

// Several requests, their children read in one query each.
export async function serializeSignatureRequests(vault: VaultClient, records: readonly RequestRecord[], children: RequestChildren): Promise<SignatureRequestObject[]> {
  return Promise.all(records.map(async (record) => serializeSignatureRequest(vault, record, { children, links: null })));
}
