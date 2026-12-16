// Caller PDFs (api.md: POST /v1/files, or inline or by URL in create).
// Every stored PDF has its own data key with the file ID as the sealing
// subject, is sealed by the vault in chunks bound to kind "original" and
// the file ID, and is stored only sealed (R1-3, R1-4). A file belongs to
// at most one request.
import { and, eq, isNull } from 'drizzle-orm';
import type { Mode } from '@/accounts/accounts-shared';
import { createPublicID } from '@/crypto/crypto-contract';
import { AppError, createParamError } from '@/errors/app-error';
import { isUniqueViolation, type AppTransaction } from '@/database/database-contract';
import { safeFetch } from '@/fetch/fetch-contract';
import { filesTable } from '@/files/files-schema';
import { MAX_PDF_BYTES } from '@/files/files-shared';
import { inspectPDF, type InspectedPDF } from '@/files/inspect-pdf';
import { readOwnHosts, type APIDeps } from '@/server/api-context';
import type { DocumentSealingContext } from '@/vault/vault-contract';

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

export type PreparedPDF = { readonly bytes: Uint8Array; readonly inspected: InspectedPDF };

// Loads and inspects a new PDF; nothing is stored or charged yet.
export async function preparePDF(deps: APIDeps, source: { readonly upload: Uint8Array } | { readonly url: string }, param: string): Promise<PreparedPDF> {
  const bytes = await loadPDFBytes(deps, source, param);
  return { bytes, inspected: await inspectPDF(bytes, param) };
}

export type StoredFile = {
  readonly fileID: string;
  readonly objectKey: string;
  readonly dataKeyWrapped: string;
  readonly keyVersion: number;
  readonly inspected: InspectedPDF;
  readonly metadataSealed?: string | null;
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

export async function insertStoredFile(tx: AppTransaction, stored: StoredFile, owner: { readonly accountID: string; readonly mode: Mode; readonly now: Date }): Promise<void> {
  await tx.insert(filesTable).values({
    id: stored.fileID, accountID: owner.accountID, mode: owner.mode, purpose: 'document', objectKey: stored.objectKey,
    sha256: stored.inspected.sha256, pageCount: stored.inspected.pageCount, byteSize: stored.inspected.byteSize,
    dataKeyWrapped: stored.dataKeyWrapped, keyVersion: stored.keyVersion, metadataSealed: stored.metadataSealed ?? null, createdAt: owner.now,
  });
}

// An uploaded document file of this key's account and mode that no
// request uses yet. RLS hides every other account's files, so another
// account's file_ ID is simply not found.
export async function findAttachableFile(tx: AppTransaction, fileID: string, param: string): Promise<{ readonly fileID: string; readonly pageCount: number }> {
  const rows = await tx.select({ id: filesTable.id, pageCount: filesTable.pageCount }).from(filesTable)
    .where(and(eq(filesTable.id, fileID), eq(filesTable.purpose, 'document'), isNull(filesTable.deletedAt)));
  const row = rows[0];
  if (row === undefined) throw createParamError('ERR_NOT_FOUND', param);
  return { fileID: row.id, pageCount: row.pageCount };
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
