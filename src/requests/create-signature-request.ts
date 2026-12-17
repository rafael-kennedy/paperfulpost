// POST /v1/signature_requests (api.md; plan 0006, API). Order matters:
// everything that can refuse the request (options, the daily test cap, the
// endpoint, the file, the address) runs before anything is stored or
// charged, and the rows are written in one transaction that re-checks the
// cap under a lock. Signature fields (unit 2b) are resolved from the PDF
// before anything is stored, so a tag or anchor that cannot be placed
// costs nothing. The pdf Worker then stamps the PDF (unit 3) with the
// request's page codes, still before anything is stored, and the stamped
// PDF is sealed under the request key and named by stamped_object_key in
// the same transaction as the request, which also records
// signature_request.created (unit 4); its outbox row is sent to the queue
// once the transaction commits. A mailed test request then goes to the
// fake mail provider (unit 5p, R4-6), which keeps the letter, and moves to
// in_mail through the shared transition before the answer is built.
import { eq, sql } from 'drizzle-orm';
import { z } from 'zod';
import type { Mode } from '@/accounts/accounts-shared';
import { insertRequestCharges, priceRequest, readPriceList, type Price } from '@/billing/billing-contract';
import { createPublicID } from '@/crypto/crypto-contract';
import { queryRows, type AppTransaction } from '@/database/database-contract';
import { createAppError, createParamError } from '@/errors/app-error';
import {
  findAttachableFile, insertStoredFile, loadSkeletonBundle, loadStoredPDF, readPDFSource, removeStoredObjects, rethrowFileAlreadyUsed,
  listUploadObjects, receivePDFFromURL, sealAndStoreStampedPDF, type AttachableFile, type PDFSource, type ReceivedDocument, type ReceivedPDF, type StoredFile,
} from '@/files/files-contract';
import { issuePageCodes, type IssuedPageCodes } from '@/requests/issue-page-codes';
import { issueSignerLinks, type IssuedLinkColumns } from '@/requests/issue-signer-links';
import { metadataIndexTable, pageCodesTable, requestsTable, signatureFieldsTable } from '@/requests/requests-schema';
import type { RequestedField, ResolvedField } from '@/pdf-worker/pdf-worker-contract';
import { checkRequestOptions, readSignerPlace, sealSignerAndMetadata, type SealedSigner } from '@/requests/seal-signer-and-metadata';
import { readRequestChildren, selectRequestRecords, serializeSignatureRequest } from '@/requests/serialize-signature-request';
import type { CreateRequestInput, SignatureRequestObject } from '@/requests/signature-request-schemas';
import { API_VERSION, readAPIKey, runAccountTransaction, type APIContext, type APIDeps } from '@/server/api-context';
import { readAccountProfile } from '@/accounts/accounts-contract';
import { assertEndpointExists, enqueueOutboxRows } from '@/webhooks/webhooks-contract';
import { recordEvent } from '@/events/events-contract';
import { logDebugCause, logEvent } from '@/server/log-event';
import { transitionSignatureRequest } from '@/requests/requests-contract';
import type { BindClaim, IdempotentOutcome } from '@/idempotency/idempotency-contract';
import type { AccountIndexKey, SealingContext } from '@/vault/vault-contract';

// Decision A4: 50 test requests per account per UTC day.
export const TEST_DAILY_CREATE_LIMIT = 50;
const DAY_MS = 24 * 60 * 60 * 1000;

const countSchema = z.object({ n: z.number().int() });

// Creates today (UTC) for this key's account and mode, under a lock that
// serializes creates of one account, so the cap holds under concurrency.
export async function countCreatesToday(tx: AppTransaction, lock: boolean): Promise<number> {
  if (lock) {
    await tx.execute(sql`select pg_advisory_xact_lock(hashtextextended('daily_creates:' || app_current_account_id() || ':' || app_current_mode(), 0))`);
  }
  const rows = await queryRows(tx, sql`
    select count(*)::int as n from requests where created_at >= date_trunc('day', app_now() at time zone 'UTC') at time zone 'UTC'`);
  return countSchema.parse(rows[0]).n;
}

export async function enforceTestDailyLimit(tx: AppTransaction, mode: Mode, lock: boolean): Promise<void> {
  if (mode === 'test' && (await countCreatesToday(tx, lock)) >= TEST_DAILY_CREATE_LIMIT) throw createAppError('ERR_TEST_MODE_DAILY_LIMIT');
}

type Preflight = {
  readonly indexKey: AccountIndexKey;
  readonly features: readonly string[];
  readonly priceList: ReadonlyMap<string, number>;
  readonly attachFile: AttachableFile | null;
};

async function readPreflight(tx: AppTransaction, key: { readonly accountID: string; readonly mode: Mode }, input: { readonly source: PDFSource; readonly webhookEndpoint: string | undefined }): Promise<Preflight> {
  await enforceTestDailyLimit(tx, key.mode, false);
  const profile = await readAccountProfile(tx, key.accountID);
  if (input.webhookEndpoint !== undefined) await assertEndpointExists(tx, input.webhookEndpoint, 'webhook_endpoint');
  const attachFile = 'fileID' in input.source ? await findAttachableFile(tx, input.source.fileID, 'file') : null;
  if (attachFile !== null) await assertFileUnused(tx, attachFile.fileID);
  return { ...profile, priceList: await readPriceList(tx), attachFile };
}

async function assertFileUnused(tx: AppTransaction, fileID: string): Promise<void> {
  const users = await tx.select({ id: requestsTable.id }).from(requestsTable).where(eq(requestsTable.fileID, fileID));
  if (users.length > 0) throw createParamError('ERR_FILE_ALREADY_USED', 'file');
}

function buildFieldRows(fields: readonly ResolvedField[], owner: { readonly requestID: string; readonly accountID: string; readonly mode: Mode; readonly now: Date }) {
  return fields.map((field, index) => ({
    requestID: owner.requestID, accountID: owner.accountID, mode: owner.mode, createdAt: owner.now, position: index + 1,
    source: field.source, kind: field.kind, label: field.label, anchorText: field.anchorText,
    page: field.page, x: field.x, y: field.y, width: field.width, height: field.height,
  }));
}

type Written = {
  readonly requestID: string;
  readonly input: CreateRequestInput;
  readonly sealing: SealingContext;
  readonly signer: SealedSigner;
  readonly links: IssuedLinkColumns;
  readonly price: Price;
  readonly pageCount: number;
  readonly fields: readonly ResolvedField[];
  readonly fileID: string;
  readonly newFile: StoredFile | null;
  readonly pageCodes: IssuedPageCodes;
  readonly stampedObjectKey: string;
  readonly stampedLayout: 'whole' | 'incremental';
};

function isMailed(delivery: CreateRequestInput['delivery']): boolean {
  return delivery === 'mail' || delivery === 'mail_with_return_envelope';
}

function statusDetailFor(delivery: CreateRequestInput['delivery']): string {
  return isMailed(delivery) ? 'printing' : 'delivered';
}

async function insertRequestRows(tx: AppTransaction, deps: APIDeps, written: Written): Promise<void> {
  const { accountID, mode } = written.sealing;
  const now = deps.clock.now();
  const owner = { requestID: written.requestID, accountID, mode, now };
  if (written.newFile !== null) await insertStoredFile(tx, written.newFile, { accountID, mode, now });
  const { input } = written;
  await tx.insert(requestsTable).values({
    id: written.requestID, accountID, mode, status: 'awaiting_signer', statusDetail: statusDetailFor(input.delivery),
    delivery: input.delivery, branding: input.branding, attestation: input.attestation, disposition: input.original.disposition,
    holdDays: input.original.disposition === 'hold' ? input.original.hold_days : null, scanRetentionDays: input.scan_retention_days,
    keepEnvelopeImage: input.keep_envelope_image, fileID: written.fileID, webhookEndpointID: input.webhook_endpoint ?? null,
    pageCount: written.pageCount, stampedObjectKey: written.stampedObjectKey, stampedLayout: written.stampedLayout, dataKeyWrapped: written.sealing.dataKeyWrapped, keyVersion: written.sealing.keyVersion,
    ...written.links, ...written.signer.columns, ...readSignerPlace(input.signer, mode), apiVersion: API_VERSION,
    expiresAt: new Date(now.getTime() + input.expires_in_days * DAY_MS), createdAt: now, updatedAt: now,
  });
  await tx.insert(signatureFieldsTable).values(buildFieldRows(written.fields, owner));
  await tx.insert(pageCodesTable).values(written.pageCodes.rows);
  if (written.signer.metadataHMACs.length > 0) {
    await tx.insert(metadataIndexTable).values(written.signer.metadataHMACs.map((entryHMAC) => ({ requestID: written.requestID, accountID, mode, entryHMAC })));
  }
  await insertRequestCharges(tx, owner, written.price);
  await tx.execute(sql`select custody_append(${written.requestID}, 'request.created', ${JSON.stringify({ page_count: written.pageCount, delivery: input.delivery, branding: input.branding })}::jsonb)`);
}

// The one commit. bind ties the Idempotency-Key claim to the request in
// the same transaction (V4-1), so a retry replays this request and a slow
// attempt whose claim was taken over rolls back here. A new PDF and the
// stamped PDF are removed only when this transaction failed (V4-2): once
// it commits, a charged request points at them (createSignatureRequest).
async function writeRequest(c: APIContext, written: Written, bind: BindClaim) {
  const deps = c.var.deps;
  return runAccountTransaction(c, async (tx) => {
    await bind(tx, written.requestID);
    await enforceTestDailyLimit(tx, written.sealing.mode, true);
    if (written.newFile === null) await assertFileUnused(tx, written.fileID);
    await insertRequestRows(tx, deps, written);
    const records = await selectRequestRecords(tx, { where: eq(requestsTable.id, written.requestID) });
    const children = await readRequestChildren(tx, [written.requestID]);
    const record = records[0];
    if (record === undefined) throw createAppError('ERR_INTERNAL');
    const snapshot = await serializeSignatureRequest(deps.vault, record, { children, links: null });
    const recorded = await recordEvent(tx, deps, {
      type: 'signature_request.created', owner: written.sealing, objectID: written.requestID, apiVersion: API_VERSION,
      request: { sealing: written.sealing, snapshot },
    });
    return { records, children, recorded };
  }).catch((error: unknown) => rethrowFileAlreadyUsed(error, 'file'));
}

// The letter goes out once the request is committed, as a real provider's
// would (nothing is mailed for a request that failed to write). If the
// provider or the transition fails, the request stays at printing and the
// failure is logged; the create itself has succeeded.
async function mailLetter(c: APIContext, letter: { readonly sealing: SealingContext; readonly bytes: () => Promise<Uint8Array> }): Promise<boolean> {
  const deps = c.var.deps;
  const requestID = letter.sealing.subjectID;
  let sent: Awaited<ReturnType<APIDeps['mail']['sendLetter']>> | null = null;
  try {
    const mailed = await deps.mail.sendLetter({ sealing: letter.sealing, bytes: await letter.bytes() });
    sent = mailed;
    const recorded = await runAccountTransaction(c, async (tx) => {
      await tx.update(requestsTable).set({ letterObjectKey: mailed.objectKey, mailTrackingID: mailed.trackingID }).where(eq(requestsTable.id, requestID));
      return transitionSignatureRequest(tx, deps, {
        requestID, status: 'awaiting_signer', statusDetail: 'in_mail', outcome: null, source: 'mail', custody: { tracking_id: mailed.trackingID },
      });
    });
    await enqueueOutboxRows(deps.queue, [recorded.outboxID]);
    return true;
  } catch (error) {
    logEvent({ level: 'error', code: 'ERR_INTERNAL', path: 'mail' });
    logDebugCause(error);
    if (sent !== null) await deps.mail.removeLetter(sent.objectKey);
    return false;
  }
}

async function reloadRequest(c: APIContext, requestID: string) {
  return runAccountTransaction(c, async (tx) => ({
    records: await selectRequestRecords(tx, { where: eq(requestsTable.id, requestID) }),
    children: await readRequestChildren(tx, [requestID]),
  }));
}

type StampBasis = { readonly kind: 'whole'; readonly bytes: Uint8Array } | { readonly kind: 'incremental'; readonly bundle: Uint8Array };
// pushes: the full rewrite's, from the pdf Worker's fields answer, passed
// back to its stamp (plan 0002, verify-26, V26-3).
type ResolvedDocument = { readonly pageCount: number; readonly newFile: StoredFile | null; readonly fields: ResolvedField[]; readonly pushes: readonly number[]; readonly basis: StampBasis };

function joinBytes(first: Uint8Array, second: Uint8Array): Uint8Array {
  const joined = new Uint8Array(first.length + second.length);
  joined.set(first, 0);
  joined.set(second, first.length);
  return joined;
}

// The file whose original precedes the tail of an incremental request.
function readOriginalFile(document: ResolvedDocument, attached: AttachableFile | null): AttachableFile | null {
  if (document.basis.kind === 'whole') return null;
  if (attached !== null) return attached;
  if (document.newFile === null) throw createAppError('ERR_INTERNAL');
  const { fileID, objectKey, dataKeyWrapped, keyVersion } = document.newFile;
  return { fileID, objectKey, dataKeyWrapped, keyVersion, pageCount: document.pageCount, skeletonObjectKey: null };
}

type FieldsCall = { readonly requested: readonly RequestedField[]; readonly param: string };

// The pdf Worker inspects the document (the inflate guard first), reads
// its text from the analysis copy and resolves the fields, in one call: on
// the skeleton of a file stamped incrementally, else on the PDF itself.
async function resolveFields(deps: APIDeps, basis: StampBasis, call: FieldsCall) {
  return basis.kind === 'incremental' ? deps.pdf.resolveSkeletonFields(basis.bundle, call) : deps.pdf.resolvePDFFields(basis.bytes, call);
}

function toBasis(document: ReceivedDocument): StampBasis {
  return document.kind === 'incremental' ? { kind: 'incremental', bundle: document.bundle } : { kind: 'whole', bytes: document.bytes };
}

// An attached file passed inspection at upload and passes it again here.
// The page count priced is the one stored at upload; the same bytes must
// still give it.
async function resolveAttachedFile(deps: APIDeps, owner: { readonly accountID: string; readonly mode: Mode }, input: { readonly file: AttachableFile; readonly requested: readonly RequestedField[] }): Promise<ResolvedDocument> {
  const { file } = input;
  const basis: StampBasis = file.skeletonObjectKey === null
    ? { kind: 'whole', bytes: await loadStoredPDF(deps, owner, file) }
    : { kind: 'incremental', bundle: await loadSkeletonBundle(deps, owner, { ...file, skeletonObjectKey: file.skeletonObjectKey }) };
  const answer = await resolveFields(deps, basis, { requested: input.requested, param: 'file' });
  if (answer.inspected.pageCount !== file.pageCount) throw createParamError('ERR_PDF_UNPROCESSABLE', 'file');
  return { pageCount: file.pageCount, newFile: null, fields: answer.fields, pushes: answer.pushes, basis };
}

async function resolveReceived(deps: APIDeps, received: ReceivedPDF, requested: readonly RequestedField[]): Promise<ResolvedDocument> {
  const basis = toBasis(received.document);
  const answer = await resolveFields(deps, basis, { requested, param: 'file' });
  const { pageCount } = answer.inspected;
  if (received.stored === null || (received.document.kind === 'incremental' && received.document.pageCount !== pageCount)) throw createParamError('ERR_PDF_UNPROCESSABLE', 'file');
  const newFile = { ...received.stored, inspected: { pageCount, sha256: received.sha256, byteSize: received.byteSize } };
  return { pageCount, newFile, fields: answer.fields, pushes: answer.pushes, basis };
}

// The stamped PDF, from the pdf Worker: the whole stamped PDF, or the tail
// appended to the original. The pages returned are the document's and any
// appended signature page.
async function stampDocument(c: APIContext, request: { readonly requestID: string; readonly input: CreateRequestInput; readonly document: ResolvedDocument }) {
  const deps = c.var.deps;
  const key = readAPIKey(c);
  const { input, document } = request;
  const returnedPages = document.pageCount + (document.fields[0]?.source === 'appended' ? 1 : 0);
  const pageCodes = await issuePageCodes(deps, { requestID: request.requestID, accountID: key.accountID, mode: key.mode, branding: input.branding, returnedPages });
  const instructions = { mode: key.mode, branding: input.branding, requested: input.signature_fields ?? [], codes: pageCodes.codes, reference: pageCodes.reference };
  const { basis } = document;
  const stamped = basis.kind === 'incremental'
    ? await deps.pdf.stampSkeleton(basis.bundle, { instructions, param: 'file' })
    : await deps.pdf.stampPDF(basis.bytes, { instructions, pushes: document.pushes, param: 'file' });
  return { pageCodes, stamped };
}

type CreateBody = { readonly input: CreateRequestInput; readonly upload: ReceivedPDF | null };

// Stored objects to remove if the request is not committed: the uploaded
// file's and the stamped PDF.
type Cleanup = { keys: string[] };

type Mailing = { readonly delivery: CreateRequestInput['delivery']; readonly sealing: SealingContext; readonly letter: () => Promise<Uint8Array>; readonly requestID: string };

// A mailed request goes to the mail provider after the create commits;
// once the letter is recorded the request is read again for the 201.
async function mailIfMailed<T>(c: APIContext, created: T, mailing: Mailing): Promise<T | Awaited<ReturnType<typeof reloadRequest>>> {
  if (!isMailed(mailing.delivery)) return created;
  return (await mailLetter(c, { sealing: mailing.sealing, bytes: mailing.letter })) ? reloadRequest(c, mailing.requestID) : created;
}


async function createAndWrite(c: APIContext, body: CreateBody, at: { readonly bind: BindClaim; readonly cleanup: Cleanup }) {
  const deps = c.var.deps;
  const key = readAPIKey(c);
  const { input } = body;
  const source = readPDFSource(input.file, body.upload, 'file');
  const preflight = await runAccountTransaction(c, async (tx) => readPreflight(tx, key, { source, webhookEndpoint: input.webhook_endpoint }));
  checkRequestOptions(input, { mode: key.mode, features: preflight.features });
  const requested = input.signature_fields ?? [];
  let document: ResolvedDocument;
  if (preflight.attachFile === null) {
    if ('fileID' in source) throw createAppError('ERR_INTERNAL');
    const received = 'received' in source ? source.received : await receivePDFFromURL(deps, source.url, { owner: key, param: 'file' });
    at.cleanup.keys.push(...listUploadObjects(received.stored));
    document = await resolveReceived(deps, received, requested);
  } else {
    document = await resolveAttachedFile(deps, key, { file: preflight.attachFile, requested });
  }
  const price = priceRequest(preflight.priceList, { pageCount: document.pageCount, branding: input.branding });
  const requestID = createPublicID('sr');
  const { pageCodes, stamped } = await stampDocument(c, { requestID, input, document });
  const subject = { accountID: key.accountID, mode: key.mode, subjectID: requestID };
  const sealing: SealingContext = { ...subject, ...(await deps.vault.createDataKey(subject)) };
  const signer = await sealSignerAndMetadata(deps.vault, { sealing, indexKey: preflight.indexKey }, input);
  const issued = await issueSignerLinks(deps);
  const stampedObjectKey = await sealAndStoreStampedPDF(deps, sealing, stamped);
  at.cleanup.keys.push(stampedObjectKey);
  const fileID = document.newFile?.fileID ?? preflight.attachFile?.fileID;
  if (fileID === undefined) throw createAppError('ERR_INTERNAL');
  const written: Written = {
    requestID, input, sealing, signer, links: issued.columns, price, pageCount: document.pageCount, fields: document.fields, fileID, newFile: document.newFile, pageCodes,
    stampedObjectKey, stampedLayout: document.basis.kind,
  };
  const loaded = await writeRequest(c, written, at.bind);
  // Committed: a charged request points at the objects now.
  at.cleanup.keys = [];
  // The letter is the whole stamped PDF: for an incremental file, its
  // original followed by the tail, as the files Worker serves it.
  const original = readOriginalFile(document, preflight.attachFile);
  const letter = async () => (original === null ? stamped : joinBytes(await loadStoredPDF(deps, key, original), stamped));
  return { loaded, issued, sealing, letter };
}

export async function createSignatureRequest(c: APIContext, body: CreateBody, bind: BindClaim): Promise<IdempotentOutcome<SignatureRequestObject>> {
  const deps = c.var.deps;
  const cleanup: Cleanup = { keys: listUploadObjects(body.upload?.stored ?? null) };
  let created;
  try {
    created = await createAndWrite(c, body, { bind, cleanup });
  } catch (error) {
    await removeStoredObjects(deps, cleanup.keys);
    throw error;
  }
  const { issued, sealing, letter } = created;
  await enqueueOutboxRows(deps.queue, [created.loaded.recorded.outboxID]);
  const loaded = await mailIfMailed(c, created.loaded, { delivery: body.input.delivery, sealing, letter, requestID: sealing.subjectID });
  const record = loaded.records[0];
  if (record === undefined) throw createAppError('ERR_INTERNAL');
  const body201 = await serializeSignatureRequest(deps.vault, record, { children: loaded.children, links: issued.links });
  return { body: body201, savedBody: { ...body201, signer_url: null, pdf_url: null }, sealing };
}
