// POST /v1/signature_requests (api.md). Order matters: everything that can
// refuse the request (options, the daily test cap, the endpoint, the file,
// the address, a signature field that cannot be placed) runs before
// anything is charged. The pdf Worker stamps the PDF with the request's
// page codes, and the stamped PDF is sealed under the request key and
// stored. One transaction then writes the request, re-checks the cap
// under a lock and records signature_request.created; its outbox row goes
// to the queue once it commits. A mailed request then goes to the mail
// provider and moves to in_mail through the shared transition.
import { eq, sql } from 'drizzle-orm';
import { z } from 'zod';
import type { Mode } from '@/accounts/accounts-shared';
import { chargeAccount, checkBalanceCovers, priceRequest, readAvailableBalance, readPriceList, takeSpendSlot, type Price } from '@/billing/billing-contract';
import { createPublicID } from '@/crypto/crypto-contract';
import { queryRows, type AppTransaction } from '@/database/database-contract';
import { createAppError, createParamError } from '@/errors/app-error';
import { findAttachableFile, insertStoredFile, loadSkeletonBundle, loadStoredPDF, removeStoredObjects, rethrowFileAlreadyUsed, sealAndStoreStampedPDF, type AttachableFile, type StoredFile } from '@/files/files-contract';
import { readPDFSource, listUploadObjects, receivePDFFromURL, type PDFSource, type ReceivedDocument, type ReceivedPDF, type UploadDeps } from '@/uploads/uploads-contract';
import { issuePageCodes, type IssuedPageCodes } from '@/requests/issue-page-codes';
import { issueSignerLinks, type IssuedLinkColumns } from '@/requests/issue-signer-links';
import { metadataIndexTable, pageCodesTable, requestsTable, signatureFieldsTable } from '@/requests/requests-schema';
import type { RequestedField, ResolvedField } from '@/pdf-worker/pdf-worker-contract';
import { checkRequestOptions, readSignerPlace, sealSignerAndMetadata, type SealedSigner } from '@/requests/seal-signer-and-metadata';
import { retrieveSignatureRequest } from '@/requests/read-signature-requests';
import type { CreateRequestInput, SignatureRequestObject } from '@/requests/signature-request-schemas';
import { runAccountTransaction, type APIDeps, type AccountScope } from '@/api-kit/api-context';
import { readAccountProfile } from '@/accounts/accounts-contract';
import { assertEndpointExists, enqueueOutboxRows } from '@/webhooks/webhooks-contract';
import { recordEvent, type RecordedEvent } from '@/events/events-contract';
import { API_VERSION } from '@/events/events-shared';
import { logDebugCause, logEvent, METRIC_OUTBOUND_REFUSED } from '@/logging/logging-contract';
import { checkReturnEnvelopeFits, verifyAddress, type OutboundLetter } from '@/mail/mail-contract';
import { ALERT_LETTER_BUDGET } from '@/ops-alerts/ops-alerts-shared';
import { readRequestSnapshot, transitionSignatureRequest, type TransitionDeps } from '@/requests/requests-contract';
import type { BindClaim, IdempotentOutcome } from '@/idempotency/idempotency-contract';
import type { AccountIndexKey, SealingContext } from '@/vault/vault-contract';
import { concatBytes } from '@/bytes/bytes-contract';
import { DAY } from '@/clock/clock-contract';
import { isMailedDelivery } from '@/requests/requests-shared';
import { readPriceOptions } from '@/requests/read-price-options';

// What this file reaches besides the database and the clock.
type Scope = AccountScope<keyof UploadDeps | keyof TransitionDeps | 'mail' | 'verifyAddress' | 'alertOperator' | 'queue' | 'secrets'>;

// 50 test requests per account per UTC day.
const TEST_DAILY_CREATE_LIMIT = 50;

const countSchema = z.object({ n: z.number().int() });

// Creates today (UTC) for this key's account and mode, under a lock that
// serializes creates of one account, so the cap holds under concurrency.
async function countCreatesToday(tx: AppTransaction, lock: boolean): Promise<number> {
  if (lock) {
    await tx.execute(sql`select pg_advisory_xact_lock(hashtextextended('daily_creates:' || app_current_account_id() || ':' || app_current_mode(), 0))`);
  }
  const rows = await queryRows(tx, sql`
    select count(*)::int as n from requests where created_at >= date_trunc('day', app_now() at time zone 'UTC') at time zone 'UTC'`);
  return countSchema.parse(rows[0]).n;
}

async function enforceTestDailyLimit(tx: AppTransaction, mode: Mode, lock: boolean): Promise<void> {
  if (mode === 'test' && (await countCreatesToday(tx, lock)) >= TEST_DAILY_CREATE_LIMIT) throw createAppError('ERR_TEST_MODE_DAILY_LIMIT');
}

type Preflight = {
  readonly indexKey: AccountIndexKey;
  readonly features: readonly string[];
  readonly priceList: ReadonlyMap<string, number>;
  readonly available: number;
  readonly attachFile: AttachableFile | null;
};

async function readPreflight(tx: AppTransaction, key: { readonly accountID: string; readonly mode: Mode }, input: { readonly source: PDFSource; readonly webhookEndpoint: string | undefined }): Promise<Preflight> {
  await enforceTestDailyLimit(tx, key.mode, false);
  const profile = await readAccountProfile(tx, key.accountID);
  if (input.webhookEndpoint !== undefined) await assertEndpointExists(tx, input.webhookEndpoint, 'webhook_endpoint');
  const attachFile = 'fileID' in input.source ? await findAttachableFile(tx, input.source.fileID, 'file') : null;
  if (attachFile !== null) await assertFileUnused(tx, attachFile.fileID);
  return { ...profile, priceList: await readPriceList(tx), available: await readAvailableBalance(tx), attachFile };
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

function statusDetailFor(delivery: CreateRequestInput['delivery']): string {
  return isMailedDelivery(delivery) ? 'printing' : 'delivered';
}

// A live letter takes one of the month's slots, which a create that does
// not commit gives back. Taken after the charge, so every transaction locks
// the balance before the counter. True when this take is due an alert.
async function takeLetterSlot(tx: AppTransaction, owner: { readonly accountID: string; readonly mode: Mode }, delivery: CreateRequestInput['delivery']): Promise<boolean> {
  if (owner.mode !== 'live' || !isMailedDelivery(delivery)) return false;
  const slot = await takeSpendSlot(tx, { kind: 'letter', accountID: owner.accountID, mode: owner.mode });
  if (slot.taken) return slot.alertDue;
  logEvent({ level: 'info', metric: METRIC_OUTBOUND_REFUSED, budget: 'letter', reason: slot.refusedBy });
  throw createAppError('ERR_OUTBOUND_CAPACITY');
}

// What the commit leaves to do once it has happened.
type Inserted = { readonly balanceLow: RecordedEvent | null; readonly letterAlertDue: boolean };

async function insertRequestRows(tx: AppTransaction, deps: TransitionDeps, written: Written): Promise<Inserted> {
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
    expiresAt: new Date(now.getTime() + input.expires_in_days * DAY), createdAt: now, updatedAt: now,
  });
  await tx.insert(signatureFieldsTable).values(buildFieldRows(written.fields, owner));
  await tx.insert(pageCodesTable).values(written.pageCodes.rows);
  if (written.signer.metadataHMACs.length > 0) {
    await tx.insert(metadataIndexTable).values(written.signer.metadataHMACs.map((entryHMAC) => ({ requestID: written.requestID, accountID, mode, entryHMAC })));
  }
  const balanceLow = await chargeAccount(tx, deps, { owner, price: written.price });
  const letterAlertDue = await takeLetterSlot(tx, owner, input.delivery);
  await tx.execute(sql`select custody_append(${written.requestID}, 'request.created', ${JSON.stringify({ page_count: written.pageCount, delivery: input.delivery, branding: input.branding })}::jsonb)`);
  return { balanceLow, letterAlertDue };
}

// The one commit. bind ties the Idempotency-Key claim to the request in
// the same transaction, so a retry replays this request and a slow
// attempt whose claim was taken over rolls back here. The charge is in it
// too: a live create the balance cannot cover rolls back whole. Returns
// the outbox rows to send.
async function writeRequest(scope: Scope, written: Written, bind: BindClaim): Promise<{ readonly outboxIDs: string[]; readonly letterAlertDue: boolean }> {
  const deps = scope.deps;
  return runAccountTransaction(scope, async (tx) => {
    await bind(tx, written.requestID);
    await enforceTestDailyLimit(tx, written.sealing.mode, true);
    if (written.newFile === null) await assertFileUnused(tx, written.fileID);
    const { balanceLow, letterAlertDue } = await insertRequestRows(tx, deps, written);
    const { sealing, snapshot } = await readRequestSnapshot(tx, deps.vault, written.requestID);
    const created = await recordEvent(tx, deps, {
      type: 'signature_request.created', owner: sealing, objectID: written.requestID, apiVersion: API_VERSION, request: { sealing, snapshot },
    });
    const outboxIDs = balanceLow === null ? [created.outboxID] : [created.outboxID, balanceLow.outboxID];
    return { outboxIDs, letterAlertDue };
  }).catch((error: unknown) => rethrowFileAlreadyUsed(error, 'file'));
}

// The letter goes out once the request is committed, as a real provider's
// would (nothing is mailed for a request that failed to write). If the
// provider or the transition fails, the request stays at printing and the
// failure is logged; the create itself has succeeded.
async function mailLetter(scope: Scope, letter: Omit<OutboundLetter, 'bytes'> & { readonly bytes: () => Promise<Uint8Array> }): Promise<void> {
  const deps = scope.deps;
  const requestID = letter.sealing.subjectID;
  let sent: Extract<Awaited<ReturnType<APIDeps['mail']['sendLetter']>>, { kind: 'accepted' }> | null = null;
  try {
    const mailed = await deps.mail.sendLetter({ ...letter, bytes: await letter.bytes() });
    if (mailed.kind !== 'accepted') throw createAppError('ERR_INTERNAL');
    sent = mailed;
    const recorded = await runAccountTransaction(scope, async (tx) => {
      await tx.update(requestsTable).set({ letterObjectKey: mailed.objectKey, mailTrackingID: mailed.trackingID }).where(eq(requestsTable.id, requestID));
      return transitionSignatureRequest(tx, deps, {
        requestID, status: 'awaiting_signer', statusDetail: 'in_mail', outcome: null, source: 'mail', custody: { tracking_id: mailed.trackingID },
      });
    });
    await enqueueOutboxRows(deps.queue, [recorded.outboxID]);
  } catch (error) {
    logEvent({ level: 'error', code: 'ERR_INTERNAL', path: 'mail' });
    logDebugCause(error);
    if (sent !== null && sent.objectKey !== null) await deps.mail.removeLetter(sent.objectKey);
  }
}

type StampBasis = { readonly kind: 'whole'; readonly bytes: Uint8Array } | { readonly kind: 'incremental'; readonly bundle: Uint8Array };
// pushes: the full rewrite's, from the pdf Worker's fields answer, passed
// back to its stamp.
type ResolvedDocument = { readonly pageCount: number; readonly newFile: StoredFile | null; readonly fields: ResolvedField[]; readonly pushes: readonly number[]; readonly basis: StampBasis };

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
async function resolveFields(deps: Pick<APIDeps, 'pdf'>, basis: StampBasis, call: FieldsCall) {
  return basis.kind === 'incremental' ? deps.pdf.resolveSkeletonFields(basis.bundle, call) : deps.pdf.resolvePDFFields(basis.bytes, call);
}

function toBasis(document: ReceivedDocument): StampBasis {
  return document.kind === 'incremental' ? { kind: 'incremental', bundle: document.bundle } : { kind: 'whole', bytes: document.bytes };
}

// An attached file passed inspection at upload and passes it again here.
// The page count priced is the one stored at upload; the same bytes must
// still give it.
async function resolveAttachedFile(deps: Pick<APIDeps, 'vault' | 'blobs' | 'pdf'>, owner: { readonly accountID: string; readonly mode: Mode }, input: { readonly file: AttachableFile; readonly requested: readonly RequestedField[] }): Promise<ResolvedDocument> {
  const { file } = input;
  const basis: StampBasis = file.skeletonObjectKey === null
    ? { kind: 'whole', bytes: await loadStoredPDF(deps, owner, file) }
    : { kind: 'incremental', bundle: await loadSkeletonBundle(deps, owner, { ...file, skeletonObjectKey: file.skeletonObjectKey }) };
  const answer = await resolveFields(deps, basis, { requested: input.requested, param: 'file' });
  if (answer.inspected.pageCount !== file.pageCount) throw createParamError('ERR_PDF_UNPROCESSABLE', 'file');
  return { pageCount: file.pageCount, newFile: null, fields: answer.fields, pushes: answer.pushes, basis };
}

async function resolveReceived(deps: Pick<APIDeps, 'pdf'>, received: ReceivedPDF, requested: readonly RequestedField[]): Promise<ResolvedDocument> {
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
async function stampDocument(scope: Scope, request: { readonly requestID: string; readonly input: CreateRequestInput; readonly document: ResolvedDocument }) {
  const deps = scope.deps;
  const key = scope.principal;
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

// The pages that go in the envelope: the caller's, and the signature page
// appended when they placed no field.
function checkEnvelope(input: CreateRequestInput, document: ResolvedDocument): void {
  const documentPages = document.pageCount + (document.fields[0]?.source === 'appended' ? 1 : 0);
  checkReturnEnvelopeFits({ delivery: input.delivery, branding: input.branding, documentPages });
}

type CreateBody = { readonly input: CreateRequestInput; readonly upload: ReceivedPDF | null };

// The signer as the letter and the verification address them; only a
// mailed request has one (checkRequestOptions requires the address).
function readAddressee(input: CreateRequestInput): OutboundLetter['to'] | null {
  const { name, address } = input.signer;
  return isMailedDelivery(input.delivery) && address !== undefined ? { name, ...address } : null;
}

// A live letter's address is checked before we stamp or charge: only after
// the balance covers the price, because each check is paid for.
async function verifyLiveAddressee(scope: Scope, input: CreateRequestInput): Promise<void> {
  const deps = scope.deps;
  const { accountID, mode } = scope.principal;
  const addressee = readAddressee(input);
  if (mode !== 'live' || addressee === null) return;
  await verifyAddress({
    verifier: deps.verifyAddress,
    takeSlot: async () => runAccountTransaction(scope, async (tx) => takeSpendSlot(tx, { kind: 'verification', accountID, mode })),
    alertOperator: deps.alertOperator,
  }, addressee);
}

// Everything before the commit: preflight, the document, the stamp and the
// sealed rows. stored collects each object it stores, for
// createSignatureRequest to remove if the request is never committed.
async function prepareRequest(scope: Scope, body: CreateBody, stored: string[]) {
  const deps = scope.deps;
  const key = scope.principal;
  const { input } = body;
  const source = readPDFSource(input.file, body.upload, 'file');
  const preflight = await runAccountTransaction(scope, async (tx) => readPreflight(tx, key, { source, webhookEndpoint: input.webhook_endpoint }));
  checkRequestOptions(input, { mode: key.mode, features: preflight.features });
  const requested = input.signature_fields ?? [];
  let document: ResolvedDocument;
  if (preflight.attachFile === null) {
    if ('fileID' in source) throw createAppError('ERR_INTERNAL');
    const received = 'received' in source ? source.received : await receivePDFFromURL(deps, source.url, { owner: key, param: 'file' });
    stored.push(...listUploadObjects(received.stored));
    document = await resolveReceived(deps, received, requested);
  } else {
    document = await resolveAttachedFile(deps, key, { file: preflight.attachFile, requested });
  }
  checkEnvelope(input, document);
  const price = priceRequest(preflight.priceList, readPriceOptions(input, { mode: key.mode, pageCount: document.pageCount }));
  checkBalanceCovers(preflight.available, { mode: key.mode, price });
  await verifyLiveAddressee(scope, input);
  const requestID = createPublicID('sr');
  const { pageCodes, stamped } = await stampDocument(scope, { requestID, input, document });
  const subject = { accountID: key.accountID, mode: key.mode, subjectID: requestID };
  const sealing: SealingContext = { ...subject, ...(await deps.vault.createDataKey(subject)) };
  const signer = await sealSignerAndMetadata(deps.vault, { sealing, indexKey: preflight.indexKey }, input);
  const issued = await issueSignerLinks(deps);
  const stampedObjectKey = await sealAndStoreStampedPDF(deps, sealing, stamped);
  stored.push(stampedObjectKey);
  const fileID = document.newFile?.fileID ?? preflight.attachFile?.fileID;
  if (fileID === undefined) throw createAppError('ERR_INTERNAL');
  const written: Written = {
    requestID, input, sealing, signer, links: issued.columns, price, pageCount: document.pageCount, fields: document.fields, fileID, newFile: document.newFile, pageCodes,
    stampedObjectKey, stampedLayout: document.basis.kind,
  };
  // The letter is the whole stamped PDF: for an incremental file, its
  // original followed by the tail, as the files Worker serves it.
  const original = readOriginalFile(document, preflight.attachFile);
  const letter = async () => (original === null ? stamped : concatBytes([await loadStoredPDF(deps, key, original), stamped]));
  return { written, issued, letter };
}

export async function createSignatureRequest(scope: Scope, body: CreateBody, bind: BindClaim): Promise<IdempotentOutcome<SignatureRequestObject>> {
  const deps = scope.deps;
  // Objects this create stored, removed if it fails before its commit. The
  // try ends at the commit: from then on a charged request points at them, so
  // nothing after it may remove them.
  const stored = listUploadObjects(body.upload?.stored ?? null);
  let prepared;
  let committed;
  try {
    prepared = await prepareRequest(scope, body, stored);
    committed = await writeRequest(scope, prepared.written, bind);
  } catch (error) {
    await removeStoredObjects(deps, stored);
    throw error;
  }
  const { written, issued, letter } = prepared;
  await enqueueOutboxRows(deps.queue, committed.outboxIDs);
  if (committed.letterAlertDue) await deps.alertOperator(ALERT_LETTER_BUDGET, {});
  const addressee = readAddressee(written.input);
  if (addressee !== null) {
    const returnEnvelope = written.input.delivery === 'mail_with_return_envelope';
    await mailLetter(scope, { sealing: written.sealing, bytes: letter, to: addressee, returnEnvelope });
  }
  const created = await retrieveSignatureRequest(scope, written.requestID, issued.links);
  return { body: created, savedBody: { ...created, signer_url: null, pdf_url: null }, sealing: written.sealing };
}
