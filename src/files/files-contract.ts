// Caller PDFs (api.md: POST /v1/files, or inline or by URL in create).
// Every stored PDF has its own data key with the file ID as the sealing
// subject, is sealed by the vault in chunks bound to kind "original" and
// the file ID, and is stored only sealed (R1-3, R1-4). A file belongs to
// at most one request.
import { and, eq, isNull } from 'drizzle-orm';
import type { Mode } from '@/accounts/accounts-shared';
import { computeSHA256Hex, createPublicID, createSignedValue, readSignedValue } from '@/crypto/crypto-contract';
import { AppError, createAppError, createParamError } from '@/errors/app-error';
import { z } from 'zod';
import { isUniqueViolation, type AppTransaction } from '@/database/database-contract';
import { safeFetch } from '@/fetch/fetch-contract';
import { filesTable } from '@/files/files-schema';
import { MAX_PDF_BYTES } from '@/files/files-shared';
import type { InspectedPDF, RequestedField, ResolvedField } from '@/pdf-worker/pdf-worker-contract';
import { readOwnHosts, type APIDeps } from '@/server/api-context';
import type { DocumentSealingContext, SealingContext } from '@/vault/vault-contract';

export type PDFSource = { readonly upload: Uint8Array } | { readonly url: string } | { readonly fileID: string };

// The file parameter: a file_ ID, an https URL we fetch once, or (in
// multipart) the PDF itself.
export function readPDFSource(fileParam: string | undefined, upload: Uint8Array | null, param: string): PDFSource {
  if (upload !== null) {
    if (fileParam !== undefined) throw createParamError('ERR_INVALID_REQUEST', param);
    return { upload };
  }
  if (fileParam === undefined) throw createParamError('ERR_PARAMETER_MISSING', param);
  if (/^file_[A-Za-z0-9]{1,64}$/u.test(fileParam)) return { fileID: fileParam };
  if (fileParam.startsWith('https://') || fileParam.startsWith('http://')) return { url: fileParam };
  throw createParamError('ERR_INVALID_REQUEST', param);
}

// The PDF's bytes from an upload or a URL, through the fetch guard.
async function loadPDFBytes(deps: APIDeps, source: { readonly upload: Uint8Array } | { readonly url: string }, param: string): Promise<Uint8Array> {
  if ('upload' in source) return source.upload;
  try {
    const fetched = await safeFetch(source.url, { fetcher: deps.fetcher, ownHosts: readOwnHosts(deps), maxBytes: MAX_PDF_BYTES });
    if (fetched.truncated) throw createParamError('ERR_FILE_TOO_LARGE', param);
    if (fetched.status < 200 || fetched.status > 299) throw createParamError('ERR_URL_FETCH_FAILED', param);
    return fetched.bytes;
  } catch (error) {
    if (error instanceof AppError && error.param === null && (error.code === 'ERR_URL_REFUSED' || error.code === 'ERR_URL_FETCH_FAILED')) {
      throw createParamError(error.code, param);
    }
    throw error;
  }
}

// The caller's bytes, which are sealed and stored, their hash and size,
// which this Worker computes (verify-11, V11-1), and the page count the pdf
// Worker found. Nothing in this Worker parses a caller's PDF.
type PDFFacts = InspectedPDF & { readonly sha256: string; readonly byteSize: number };
export type PreparedPDF = { readonly bytes: Uint8Array; readonly inspected: PDFFacts };

async function describePDF(bytes: Uint8Array, inspected: InspectedPDF): Promise<PreparedPDF> {
  return { bytes, inspected: { pageCount: inspected.pageCount, sha256: await computeSHA256Hex(bytes), byteSize: bytes.length } };
}

type NewPDFSource = { readonly upload: Uint8Array } | { readonly url: string };

// Loads and inspects a new PDF in the pdf Worker; nothing is stored or
// charged yet.
export async function preparePDF(deps: APIDeps, source: NewPDFSource, param: string): Promise<PreparedPDF> {
  const bytes = await loadPDFBytes(deps, source, param);
  return describePDF(bytes, await deps.pdf.inspectPDF(bytes, param));
}

// A new PDF, inspected and its signature fields resolved in one pdf Worker
// call.
export async function preparePDFWithFields(deps: APIDeps, source: NewPDFSource, call: { readonly requested: readonly RequestedField[]; readonly param: string }): Promise<{ prepared: PreparedPDF; fields: ResolvedField[] }> {
  const bytes = await loadPDFBytes(deps, source, call.param);
  const answer = await deps.pdf.resolvePDFFields(bytes, call);
  return { prepared: await describePDF(bytes, answer.inspected), fields: answer.fields };
}

export type StoredFile = {
  readonly fileID: string;
  readonly objectKey: string;
  readonly dataKeyWrapped: string;
  readonly keyVersion: number;
  readonly inspected: PDFFacts;
  readonly metadataSealed?: string | null;
  // document (an upload) unless set; scan for a returned scan (unit 4's
  // fixture, unit 5p's intake result).
  readonly purpose?: 'document' | 'scan';
};

async function collectStream(stream: ReadableStream<Uint8Array>): Promise<Uint8Array> {
  return new Uint8Array(await new Response(stream).arrayBuffer());
}

// Seals the PDF under a new file key and stores it. The caller inserts the
// row (insertStoredFile) in its own transaction and removes the object if
// that transaction fails.
export async function sealAndStorePDF(deps: APIDeps, owner: { readonly accountID: string; readonly mode: Mode }, document: PreparedPDF): Promise<StoredFile> {
  const fileID = createPublicID('file');
  const key = await deps.vault.createDataKey({ ...owner, subjectID: fileID });
  const context: DocumentSealingContext = { ...owner, subjectID: fileID, ...key, document: { kind: 'original', objectID: fileID } };
  const sealed = await collectStream(await deps.vault.sealDocument(context, new Response(new Uint8Array(document.bytes)).body ?? new ReadableStream()));
  const objectKey = `documents/${owner.mode}/${owner.accountID}/${fileID}`;
  await deps.blobs.put(objectKey, sealed, 'application/octet-stream');
  return { fileID, objectKey, ...key, inspected: document.inspected };
}

// A scan file (purpose scan) under its own key, its sealing bound to kind
// result_scan and its file ID. The caller inserts the row, as for an
// upload.
export async function sealAndStoreScan(deps: Pick<APIDeps, 'vault' | 'blobs'>, owner: { readonly accountID: string; readonly mode: Mode }, document: PreparedPDF): Promise<StoredFile> {
  const fileID = createPublicID('file');
  const key = await deps.vault.createDataKey({ ...owner, subjectID: fileID });
  const context: DocumentSealingContext = { ...owner, subjectID: fileID, ...key, document: { kind: 'result_scan', objectID: fileID } };
  const sealed = await collectStream(await deps.vault.sealDocument(context, new Response(new Uint8Array(document.bytes)).body ?? new ReadableStream()));
  const objectKey = `documents/${owner.mode}/${owner.accountID}/${fileID}`;
  await deps.blobs.put(objectKey, sealed, 'application/octet-stream');
  return { fileID, objectKey, ...key, inspected: document.inspected, purpose: 'scan' };
}

export async function insertStoredFile(tx: AppTransaction, stored: StoredFile, owner: { readonly accountID: string; readonly mode: Mode; readonly now: Date }): Promise<void> {
  await tx.insert(filesTable).values({
    id: stored.fileID, accountID: owner.accountID, mode: owner.mode, purpose: stored.purpose ?? 'document', objectKey: stored.objectKey,
    sha256: stored.inspected.sha256, pageCount: stored.inspected.pageCount, byteSize: stored.inspected.byteSize,
    dataKeyWrapped: stored.dataKeyWrapped, keyVersion: stored.keyVersion, metadataSealed: stored.metadataSealed ?? null, createdAt: owner.now,
  });
}

export type AttachableFile = {
  readonly fileID: string;
  readonly pageCount: number;
  readonly objectKey: string;
  readonly dataKeyWrapped: string;
  readonly keyVersion: number;
};

// An uploaded document file of this key's account and mode that no
// request uses yet. RLS hides every other account's files, so another
// account's file_ ID is simply not found.
export async function findAttachableFile(tx: AppTransaction, fileID: string, param: string): Promise<AttachableFile> {
  const rows = await tx.select({
    id: filesTable.id, pageCount: filesTable.pageCount, objectKey: filesTable.objectKey, dataKeyWrapped: filesTable.dataKeyWrapped, keyVersion: filesTable.keyVersion,
  }).from(filesTable).where(and(eq(filesTable.id, fileID), eq(filesTable.purpose, 'document'), isNull(filesTable.deletedAt)));
  const row = rows[0];
  if (row === undefined) throw createParamError('ERR_NOT_FOUND', param);
  // A live file always has both (files_live_has_key; uploads store the object).
  if (row.objectKey === null || row.dataKeyWrapped === null) throw createAppError('ERR_INTERNAL');
  return { fileID: row.id, pageCount: row.pageCount, objectKey: row.objectKey, dataKeyWrapped: row.dataKeyWrapped, keyVersion: row.keyVersion };
}

// The plaintext of a stored original. It passed inspectPDF, the inflate
// guard included, when it was uploaded, and the vault refuses any object
// that was changed since.
export async function loadStoredPDF(deps: APIDeps, owner: { readonly accountID: string; readonly mode: Mode }, file: AttachableFile): Promise<Uint8Array> {
  const stored = await deps.blobs.get(file.objectKey);
  if (stored === null) throw createAppError('ERR_VAULT_OPEN_FAILED');
  const context: DocumentSealingContext = {
    ...owner, subjectID: file.fileID, dataKeyWrapped: file.dataKeyWrapped, keyVersion: file.keyVersion, document: { kind: 'original', objectID: file.fileID },
  };
  const sealed = new Response(new Uint8Array(stored.bytes)).body ?? new ReadableStream();
  return collectStream(await deps.vault.openDocument(context, sealed));
}

// The stamped PDF (unit 3), sealed under the request's key, bound to kind
// "stamped" and its object key. Returns the key; the caller stores it in
// requests.stamped_object_key in its own transaction and removes the
// object if that transaction fails.
export async function sealAndStoreStampedPDF(deps: APIDeps, sealing: SealingContext, bytes: Uint8Array): Promise<string> {
  const objectKey = `documents/${sealing.mode}/${sealing.accountID}/${sealing.subjectID}/stamped`;
  const context: DocumentSealingContext = { ...sealing, document: { kind: 'stamped', objectID: objectKey } };
  const sealed = await collectStream(await deps.vault.sealDocument(context, new Response(new Uint8Array(bytes)).body ?? new ReadableStream()));
  await deps.blobs.put(objectKey, sealed, 'application/octet-stream');
  return objectKey;
}

// The unique index on requests.file_id is the backstop for two creates
// racing on one file.
export function rethrowFileAlreadyUsed(error: unknown, param: string): never {
  if (isUniqueViolation(error, 'requests_file_unique')) throw createParamError('ERR_FILE_ALREADY_USED', param);
  throw error;
}

// Deletes stored objects by key. A failure is an error: delete_data must
// not report success while a document remains.
export async function removeStoredObjects(deps: APIDeps, objectKeys: readonly string[]): Promise<void> {
  for (const key of objectKeys) await deps.blobs.remove(key);
}

// The signer page's download button mints a 5-minute link to the files
// origin (plan 0006, The signer page), signed with FILES_LINK_SIGNING_KEY
// so the files Worker needs no session. It names the request, its stamped
// object and the signer link generation it was minted under, and expires;
// the files Worker still re-checks that the request's links are live and
// that the generation is current (files_resolve_download), so a
// revocation, rotation included (verify-13, V13-2), also ends a link
// minted before it.
export const DOWNLOAD_LINK_MS = 5 * 60 * 1000;
const downloadLinkSchema = z.object({ r: z.string().min(1).max(80), k: z.string().min(1).max(256), g: z.string().min(1).max(64), e: z.number().int() });
export type DownloadLink = { readonly requestID: string; readonly objectKey: string; readonly generation: string; readonly expiresAt: number };

export async function createDownloadPath(signingKey: string, link: DownloadLink): Promise<string> {
  return `/d/${await createSignedValue(signingKey, { r: link.requestID, k: link.objectKey, g: link.generation, e: link.expiresAt })}`;
}

// The link's request, object and generation, or null when its signature
// does not match, it cannot be read, or it has expired.
export async function readDownloadPath(signingKey: string, segment: string, now: Date): Promise<DownloadLink | null> {
  const link = await readSignedValue(signingKey, segment, (raw) => downloadLinkSchema.safeParse(raw).data ?? null);
  if (link === null || link.e <= now.getTime()) return null;
  return { requestID: link.r, objectKey: link.k, generation: link.g, expiresAt: link.e };
}

// A stamped PDF opened through the vault, as a stream for the download.
export async function openStampedPDF(deps: { readonly vault: APIDeps['vault']; readonly blobs: APIDeps['blobs'] }, context: SealingContext, objectKey: string): Promise<ReadableStream<Uint8Array>> {
  const stored = await deps.blobs.get(objectKey);
  if (stored === null) throw createAppError('ERR_NOT_FOUND');
  const sealed = new Response(new Uint8Array(stored.bytes)).body ?? new ReadableStream();
  return deps.vault.openDocument({ ...context, document: { kind: 'stamped', objectID: objectKey } }, sealed);
}
