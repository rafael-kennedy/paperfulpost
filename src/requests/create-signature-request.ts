// POST /v1/signature_requests (api.md). Order matters: everything that can
// refuse the request (options, the daily test cap, the endpoint, the file,
// the address, a signature field that cannot be placed) runs before
// anything is charged. The pdf Worker stamps the PDF with the request's
// page codes, and the stamped PDF is sealed under the request key and
// stored. One transaction then writes the request, re-checks the cap
// under a lock and records signature_request.created; its outbox row goes
// to the queue once it commits. A mailed request's send_letter task is
// written in the same transaction and sent to the pfp-tasks queue after
// it, whose consumer posts the letter (src/mail/send-letter-task.ts). An
// emailed request's signer email is sent after the commit
// (src/requests/send-signer-email.ts).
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
import type { RequestedField, ResolvedField, StampMatrix } from '@/pdf-worker/pdf-worker-contract';
import { checkRequestOptions, readSignerPlace, sealSignerAndMetadata, type SealedSigner } from '@/requests/seal-signer-and-metadata';
import { retrieveSignatureRequest } from '@/requests/read-signature-requests';
import type { CreateRequestInput, SignatureRequestObject } from '@/requests/signature-request-schemas';
import { runAccountTransaction, type APIDeps, type AccountScope } from '@/api-kit/api-context';
import { putDeadlineMarker, putImbPullMarker } from '@/deadlines/deadlines-contract';
import { readAccountProfile } from '@/accounts/accounts-contract';
import { assertEndpointExists, enqueueOutboxRows } from '@/webhooks/webhooks-contract';
import { recordEvent, type RecordedEvent } from '@/events/events-contract';
import { API_VERSION } from '@/events/events-shared';
import { logEvent, METRIC_OUTBOUND_REFUSED } from '@/logging/logging-contract';
import { checkReturnEnvelopeFits, formatAddressLines, TEST_RETURN_ADDRESS, verifyAddress, type OutboundLetter } from '@/mail/mail-contract';
import { ALERT_LETTER_BUDGET } from '@/ops-alerts/ops-alerts-shared';
import { readRequestSnapshot, type TransitionDeps } from '@/requests/requests-contract';
import type { BindClaim, IdempotentOutcome } from '@/idempotency/idempotency-contract';
import type { AccountIndexKey, SealingContext } from '@/vault/vault-contract';
import { buildReturnBarcode, takeImbSerial, type ReturnBarcode } from '@/postal/postal-contract';
import { DAY } from '@/clock/clock-contract';
import { isMailedDelivery } from '@/requests/requests-shared';
import { readPriceOptions } from '@/requests/read-price-options';
import { enqueueTasks, insertSendLetterTask, type TaskMessage } from '@/tasks/tasks-contract';
import { planSignerEmail, readSignerEmailSender, sendSignerEmail, takeSignerEmailSlot, type SignerEmailPlan, type SignerEmailSender } from '@/requests/send-signer-email';

// What this file reaches besides the database and the clock.
type Scope = AccountScope<keyof UploadDeps | keyof TransitionDeps | 'verifyAddress' | 'alertOperator' | 'queue' | 'tasks' | 'secrets' | 'deadlines' | 'email' | 'imb' | 'returnAddress'>;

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
  readonly signerEmailSender: SignerEmailSender | null;
};

type PreflightInput = { readonly source: PDFSource; readonly webhookEndpoint: string | undefined; readonly delivery: CreateRequestInput['delivery'] };

async function readPreflight(tx: AppTransaction, key: { readonly accountID: string; readonly mode: Mode }, input: PreflightInput): Promise<Preflight> {
  await enforceTestDailyLimit(tx, key.mode, false);
  const profile = await readAccountProfile(tx, key.accountID);
  if (input.webhookEndpoint !== undefined) await assertEndpointExists(tx, input.webhookEndpoint, 'webhook_endpoint');
  const attachFile = 'fileID' in input.source ? await findAttachableFile(tx, input.source.fileID, 'file') : null;
  if (attachFile !== null) await assertFileUnused(tx, attachFile.fileID);
  const signerEmailSender = await readSignerEmailSender(tx, input.delivery);
  return { ...profile, priceList: await readPriceList(tx), available: await readAvailableBalance(tx), attachFile, signerEmailSender };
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
  readonly signerEmail: SignerEmailPlan | null;
  readonly imbDigits: string | null;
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
type Inserted = { readonly balanceLow: RecordedEvent | null; readonly letterAlertDue: boolean; readonly signerEmailAlertDue: boolean; readonly tasks: TaskMessage[] };

async function insertRequestRows(tx: AppTransaction, deps: TransitionDeps & Pick<APIDeps, 'deadlines'>, written: Written): Promise<Inserted> {
  const { accountID, mode } = written.sealing;
  const now = deps.clock.now();
  const owner = { requestID: written.requestID, accountID, mode, now };
  if (written.newFile !== null) await insertStoredFile(tx, written.newFile, { accountID, mode, now });
  const { input } = written;
  const expiresAt = new Date(now.getTime() + input.expires_in_days * DAY);
  // The deadlines pass expires it; a create whose marker fails does not
  // commit.
  await putDeadlineMarker(deps.deadlines, { dueAt: expiresAt, granularity: 'hour' }, now);
  if (written.imbDigits !== null) await putImbPullMarker(deps.deadlines, now);
  await tx.insert(requestsTable).values({
    id: written.requestID, accountID, mode, status: 'awaiting_signer', statusDetail: statusDetailFor(input.delivery),
    delivery: input.delivery, branding: input.branding, attestation: input.attestation, disposition: input.original.disposition,
    holdDays: input.original.disposition === 'hold' ? input.original.hold_days : null, scanRetentionDays: input.scan_retention_days,
    keepEnvelopeImage: input.keep_envelope_image, fileID: written.fileID, webhookEndpointID: input.webhook_endpoint ?? null,
    pageCount: written.pageCount, stampedObjectKey: written.stampedObjectKey, stampedLayout: written.stampedLayout, dataKeyWrapped: written.sealing.dataKeyWrapped, keyVersion: written.sealing.keyVersion,
    imbDigits: written.imbDigits, ...written.links, ...written.signer.columns, ...readSignerPlace(input.signer, mode), apiVersion: API_VERSION,
    expiresAt, createdAt: now, updatedAt: now,
  });
  await tx.insert(signatureFieldsTable).values(buildFieldRows(written.fields, owner));
  await tx.insert(pageCodesTable).values(written.pageCodes.rows);
  if (written.signer.metadataHMACs.length > 0) {
    await tx.insert(metadataIndexTable).values(written.signer.metadataHMACs.map((entryHMAC) => ({ requestID: written.requestID, accountID, mode, entryHMAC })));
  }
  const balanceLow = await chargeAccount(tx, deps, { owner, price: written.price });
  const letterAlertDue = await takeLetterSlot(tx, owner, input.delivery);
  const signerEmailAlertDue = written.signerEmail !== null && (await takeSignerEmailSlot(tx, owner));
  await tx.execute(sql`select custody_append(${written.requestID}, 'request.created', ${JSON.stringify({ page_count: written.pageCount, delivery: input.delivery, branding: input.branding })}::jsonb)`);
  const tasks = isMailedDelivery(input.delivery) ? [await insertSendLetterTask(tx, owner)] : [];
  return { balanceLow, letterAlertDue, signerEmailAlertDue, tasks };
}

// The one commit. bind ties the Idempotency-Key claim to the request in
// the same transaction, so a retry replays this request and a slow
// attempt whose claim was taken over rolls back here. The charge is in it
// too: a live create the balance cannot cover rolls back whole. Returns
// the outbox rows and the tasks to send.
type Committed = { readonly outboxIDs: string[]; readonly letterAlertDue: boolean; readonly signerEmailAlertDue: boolean; readonly tasks: TaskMessage[] };

async function writeRequest(scope: Scope, written: Written, bind: BindClaim): Promise<Committed> {
  const deps = scope.deps;
  return runAccountTransaction(scope, async (tx) => {
    await bind(tx, written.requestID);
    await enforceTestDailyLimit(tx, written.sealing.mode, true);
    if (written.newFile === null) await assertFileUnused(tx, written.fileID);
    const { balanceLow, letterAlertDue, signerEmailAlertDue, tasks } = await insertRequestRows(tx, deps, written);
    const { sealing, snapshot } = await readRequestSnapshot(tx, deps.vault, written.requestID);
    const created = await recordEvent(tx, deps, {
      type: 'signature_request.created', owner: sealing, objectID: written.requestID, apiVersion: API_VERSION, request: { sealing, snapshot },
    });
    const outboxIDs = balanceLow === null ? [created.outboxID] : [created.outboxID, balanceLow.outboxID];
    return { outboxIDs, letterAlertDue, signerEmailAlertDue, tasks };
  }).catch((error: unknown) => rethrowFileAlreadyUsed(error, 'file'));
}

type StampBasis = { readonly kind: 'whole'; readonly bytes: Uint8Array } | { readonly kind: 'incremental'; readonly bundle: Uint8Array };
// pushes: the full rewrite's, from the pdf Worker's fields answer, passed
// back to its stamp.
type ResolvedDocument = { readonly pageCount: number; readonly newFile: StoredFile | null; readonly fields: ResolvedField[]; readonly pushes: readonly number[]; readonly basis: StampBasis };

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

// Each page code row gets the transform its page was stamped with, for the
// console's field check; pages past the caller's (the appended signature
// page, an unbranded reference) are drawn as they are.
function placePageCodes(pageCodes: IssuedPageCodes, stamp: { readonly matrices: readonly StampMatrix[]; readonly pageCount: number }): IssuedPageCodes {
  if (stamp.matrices.length !== stamp.pageCount) throw createParamError('ERR_PDF_UNPROCESSABLE', 'file');
  return { ...pageCodes, rows: pageCodes.rows.map((row) => ({ ...row, stampMatrix: [...(stamp.matrices[row.page - 1] ?? IDENTITY_MATRIX)] })) };
}

const IDENTITY_MATRIX: StampMatrix = [1, 0, 0, 1, 0, 0];

// A live cover sheet gets a fresh barcode once we have a Mailer ID.
async function takeReturnBarcode(scope: Scope): Promise<ReturnBarcode | null> {
  const { imb } = scope.deps;
  if (imb === null || scope.principal.mode !== 'live') return null;
  return buildReturnBarcode(imb, await runAccountTransaction(scope, takeImbSerial));
}

// The cover sheet's return address: MAIL_FROM_ADDRESS, or for a test
// request without one the synthetic test address. A live create refuses
// without it, before anything is checked or charged.
function readReturnAddress(deps: Pick<APIDeps, 'returnAddress'>, mode: Mode): string[] {
  const address = deps.returnAddress ?? (mode === 'test' ? TEST_RETURN_ADDRESS : null);
  if (address === null) throw createAppError('ERR_CONFIG_INVALID');
  return formatAddressLines(address);
}

// The stamped PDF, from the pdf Worker: the whole stamped PDF, or the tail
// appended to the original. The pages returned are the document's and any
// appended signature page.
async function stampDocument(scope: Scope, request: { readonly requestID: string; readonly input: CreateRequestInput; readonly document: ResolvedDocument; readonly returnAddress: readonly string[] }) {
  const deps = scope.deps;
  const key = scope.principal;
  const { input, document } = request;
  const returnedPages = document.pageCount + (document.fields[0]?.source === 'appended' ? 1 : 0);
  const pageCodes = await issuePageCodes(deps, { requestID: request.requestID, accountID: key.accountID, mode: key.mode, branding: input.branding, returnedPages });
  const barcode = await takeReturnBarcode(scope);
  const instructions = {
    mode: key.mode, branding: input.branding, requested: input.signature_fields ?? [], codes: pageCodes.codes, reference: pageCodes.reference, returnAddress: [...request.returnAddress],
    ...(barcode === null ? {} : { imbBars: barcode.bars }),
  };
  const { basis } = document;
  const answer = basis.kind === 'incremental'
    ? await deps.pdf.stampSkeleton(basis.bundle, { instructions, param: 'file' })
    : await deps.pdf.stampPDF(basis.bytes, { instructions, pushes: document.pushes, param: 'file' });
  return { pageCodes: placePageCodes(pageCodes, { matrices: answer.matrices, pageCount: document.pageCount }), stamped: answer.bytes, imbDigits: barcode?.digits ?? null };
}

// The pages that go in the envelope: the caller's, and the signature page
// appended when they placed no field.
function checkEnvelope(input: CreateRequestInput, document: ResolvedDocument): void {
  const documentPages = document.pageCount + (document.fields[0]?.source === 'appended' ? 1 : 0);
  checkReturnEnvelopeFits({ delivery: input.delivery, branding: input.branding, documentPages });
}

type CreateBody = { readonly input: CreateRequestInput; readonly upload: ReceivedPDF | null };

// The signer as the letter and the verification address them; only a
// mailed request has one (checkRequestOptions requires both parts).
function readAddressee(input: CreateRequestInput): OutboundLetter['to'] | null {
  const { name, address } = input.signer;
  return isMailedDelivery(input.delivery) && name !== undefined && address !== undefined ? { name, ...address } : null;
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
  const returnAddress = readReturnAddress(deps, key.mode);
  const source = readPDFSource(input.file, body.upload, 'file');
  const preflight = await runAccountTransaction(scope, async (tx) => readPreflight(tx, key, { source, webhookEndpoint: input.webhook_endpoint, delivery: input.delivery }));
  checkRequestOptions(input, { mode: key.mode, features: preflight.features });
  const signerEmail = planSignerEmail(preflight.signerEmailSender, { mode: key.mode, signerEmail: input.signer.email });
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
  const { pageCodes, stamped, imbDigits } = await stampDocument(scope, { requestID, input, document, returnAddress });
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
    stampedObjectKey, stampedLayout: document.basis.kind, signerEmail, imbDigits,
  };
  return { written, issued };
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
  const { written, issued } = prepared;
  await enqueueOutboxRows(deps.queue, committed.outboxIDs);
  await enqueueTasks(deps.tasks, committed.tasks);
  if (committed.letterAlertDue) await deps.alertOperator(ALERT_LETTER_BUDGET, {});
  if (written.signerEmail !== null) {
    await sendSignerEmail(deps, { plan: written.signerEmail, signerURL: issued.links.signerURL, requestID: written.requestID, alertDue: committed.signerEmailAlertDue });
  }
  const created = await retrieveSignatureRequest(scope, written.requestID, issued.links);
  return { body: created, savedBody: { ...created, signer_url: null, pdf_url: null }, sealing: written.sealing };
}
