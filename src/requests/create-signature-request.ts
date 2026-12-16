// POST /v1/signature_requests (api.md; plan 0006, API). Order matters:
// everything that can refuse the request (options, the daily test cap, the
// endpoint, the file, the address) runs before anything is stored or
// charged, and the rows are written in one transaction that re-checks the
// cap under a lock. Units fill these seams: 2b resolves text tags and
// anchors into signature_fields, 3 stamps the PDF and sets
// stamped_object_key, 4 records signature_request.created.
import { eq, sql } from 'drizzle-orm';
import { z } from 'zod';
import type { Mode } from '@/accounts/accounts-shared';
import { insertRequestCharges, priceRequest, readPriceList, type Price } from '@/billing/billing-contract';
import { createPublicID } from '@/crypto/crypto-contract';
import { queryRows, type AppTransaction } from '@/database/database-contract';
import { createAppError, createParamError } from '@/errors/app-error';
import {
  findAttachableFile, insertStoredFile, preparePDF, readPDFSource, removeStoredObjects, rethrowFileAlreadyUsed, sealAndStorePDF,
  type PDFSource, type PreparedPDF, type StoredFile,
} from '@/files/files-contract';
import { issueSignerLinks, type IssuedLinkColumns } from '@/requests/issue-signer-links';
import { metadataIndexTable, requestsTable, signatureFieldsTable } from '@/requests/requests-schema';
import { checkRequestOptions, sealSignerAndMetadata, type SealedSigner } from '@/requests/seal-signer-and-metadata';
import { readRequestChildren, selectRequestRecords, serializeSignatureRequest } from '@/requests/serialize-signature-request';
import type { CreateRequestInput, SignatureRequestObject } from '@/requests/signature-request-schemas';
import { API_VERSION, readAPIKey, runAccountTransaction, type APIContext, type APIDeps } from '@/server/api-context';
import { readAccountProfile } from '@/accounts/accounts-contract';
import { assertEndpointExists } from '@/webhooks/webhooks-contract';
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
  readonly attachFile: { readonly fileID: string; readonly pageCount: number } | null;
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

// Rectangles must sit on a page of the document. Anchors and text tags are
// unit 2b's (signature_field_not_found arrives with it).
function checkFieldPages(input: CreateRequestInput, pageCount: number): void {
  for (const [index, field] of (input.signature_fields ?? []).entries()) {
    if ('anchor' in field) throw createParamError('ERR_NOT_AVAILABLE_YET', `signature_fields.${String(index)}.anchor`);
    if (field.page > pageCount) throw createParamError('ERR_INVALID_REQUEST', `signature_fields.${String(index)}.page`);
  }
}

// Without fields, the signer signs on a page appended after the document
// (api.md, Signature placement); unit 3 draws that page.
function buildFieldRows(input: CreateRequestInput, owner: { readonly requestID: string; readonly accountID: string; readonly mode: Mode; readonly now: Date }, pageCount: number) {
  const base = { requestID: owner.requestID, accountID: owner.accountID, mode: owner.mode, createdAt: owner.now };
  const rects = (input.signature_fields ?? []).flatMap((field) => ('anchor' in field ? [] : [field]));
  if (rects.length === 0) {
    return [{ ...base, position: 1, source: 'appended', kind: 'sign', label: null, page: pageCount + 1, x: 72, y: 576, width: 288, height: 72 }];
  }
  return rects.map((field, index) => ({
    ...base, position: index + 1, source: 'rect', kind: field.kind, label: field.label ?? null,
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
  readonly fileID: string;
  readonly newFile: StoredFile | null;
};

function statusDetailFor(delivery: CreateRequestInput['delivery']): string {
  return delivery === 'mail' || delivery === 'mail_with_return_envelope' ? 'printing' : 'delivered';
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
    pageCount: written.pageCount, dataKeyWrapped: written.sealing.dataKeyWrapped, keyVersion: written.sealing.keyVersion,
    ...written.links, ...written.signer.columns, apiVersion: API_VERSION,
    expiresAt: new Date(now.getTime() + input.expires_in_days * DAY_MS), createdAt: now, updatedAt: now,
  });
  await tx.insert(signatureFieldsTable).values(buildFieldRows(input, owner, written.pageCount));
  if (written.signer.metadataHMACs.length > 0) {
    await tx.insert(metadataIndexTable).values(written.signer.metadataHMACs.map((entryHMAC) => ({ requestID: written.requestID, accountID, mode, entryHMAC })));
  }
  await insertRequestCharges(tx, owner, written.price);
  await tx.execute(sql`select custody_append(${written.requestID}, 'request.created', ${JSON.stringify({ page_count: written.pageCount, delivery: input.delivery, branding: input.branding })}::jsonb)`);
}

// The one commit. bind ties the Idempotency-Key claim to the request in
// the same transaction (V4-1), so a retry replays this request and a slow
// attempt whose claim was taken over rolls back here. A new PDF is removed
// only when this transaction failed (V4-2): once it commits, a charged
// request points at the object.
async function writeRequest(c: APIContext, written: Written, bind: BindClaim) {
  const deps = c.var.deps;
  try {
    return await runAccountTransaction(c, async (tx) => {
      await bind(tx, written.requestID);
      await enforceTestDailyLimit(tx, written.sealing.mode, true);
      if (written.newFile === null) await assertFileUnused(tx, written.fileID);
      await insertRequestRows(tx, deps, written);
      const records = await selectRequestRecords(tx, { where: eq(requestsTable.id, written.requestID) });
      return { records, children: await readRequestChildren(tx, [written.requestID]) };
    }).catch((error: unknown) => rethrowFileAlreadyUsed(error, 'file'));
  } catch (error) {
    if (written.newFile !== null) await removeStoredObjects(deps, [written.newFile.objectKey]);
    throw error;
  }
}

async function resolveDocument(deps: APIDeps, source: PDFSource, preflight: Preflight): Promise<{ readonly pageCount: number; readonly prepared: PreparedPDF | null }> {
  if (preflight.attachFile !== null) return { pageCount: preflight.attachFile.pageCount, prepared: null };
  if ('fileID' in source) throw createAppError('ERR_INTERNAL');
  const prepared = await preparePDF(deps, source, 'file');
  return { pageCount: prepared.inspected.pageCount, prepared };
}

export async function createSignatureRequest(
  c: APIContext, body: { readonly input: CreateRequestInput; readonly upload: Uint8Array | null }, bind: BindClaim,
): Promise<IdempotentOutcome<SignatureRequestObject>> {
  const deps = c.var.deps;
  const key = readAPIKey(c);
  const { input } = body;
  const source = readPDFSource(input.file, body.upload, 'file');
  const preflight = await runAccountTransaction(c, async (tx) => readPreflight(tx, key, { source, webhookEndpoint: input.webhook_endpoint }));
  checkRequestOptions(input, { mode: key.mode, features: preflight.features });
  const document = await resolveDocument(deps, source, preflight);
  checkFieldPages(input, document.pageCount);
  const price = priceRequest(preflight.priceList, { pageCount: document.pageCount, branding: input.branding });
  const requestID = createPublicID('sr');
  const subject = { accountID: key.accountID, mode: key.mode, subjectID: requestID };
  const sealing: SealingContext = { ...subject, ...(await deps.vault.createDataKey(subject)) };
  const signer = await sealSignerAndMetadata(deps.vault, { sealing, indexKey: preflight.indexKey }, input);
  const issued = await issueSignerLinks(deps);
  const newFile = document.prepared === null ? null : await sealAndStorePDF(deps, key, document.prepared);
  const fileID = newFile?.fileID ?? preflight.attachFile?.fileID;
  if (fileID === undefined) throw createAppError('ERR_INTERNAL');
  const written: Written = { requestID, input, sealing, signer, links: issued.columns, price, pageCount: document.pageCount, fileID, newFile };
  const loaded = await writeRequest(c, written, bind);
  const record = loaded.records[0];
  if (record === undefined) throw createAppError('ERR_INTERNAL');
  const body201 = await serializeSignatureRequest(deps.vault, record, { children: loaded.children, links: issued.links });
  return { body: body201, savedBody: { ...body201, signer_url: null, pdf_url: null }, sealing };
}
