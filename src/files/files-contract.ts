// Caller PDFs (api.md: POST /v1/files, or inline or by URL in create).
// Every stored PDF has its own data key with the file ID as the sealing
// subject, is sealed by the vault in chunks bound to kind "original" and
// the file ID, and is stored only sealed (R1-3, R1-4). A file belongs to
// at most one request.
import { and, eq, isNull } from 'drizzle-orm';
import { getDocumentProxy } from 'unpdf';
import type { Mode } from '@/accounts/accounts-shared';
import { createPublicID } from '@/crypto/crypto-contract';
import { AppError, createAppError, createParamError } from '@/errors/app-error';
import { isUniqueViolation, type AppTransaction } from '@/database/database-contract';
import { safeFetch } from '@/fetch/fetch-contract';
import { buildPageLayout, type PageLayout, type TextRun } from '@/files/build-page-layout';
import { filesTable } from '@/files/files-schema';
import { MAX_PDF_BYTES } from '@/files/files-shared';
import type { AnalysisCopy } from '@/files/build-analysis-copy';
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

// The caller's bytes, which are sealed and stored, and the analysis copy,
// which is all pdfjs reads (verify-08).
export type PreparedPDF = { readonly bytes: Uint8Array; readonly inspected: InspectedPDF; readonly analysisCopy: AnalysisCopy };

// Loads and inspects a new PDF; nothing is stored or charged yet.
export async function preparePDF(deps: APIDeps, source: { readonly upload: Uint8Array } | { readonly url: string }, param: string): Promise<PreparedPDF> {
  const bytes = await loadPDFBytes(deps, source, param);
  return { bytes, ...(await inspectPDF(bytes, param)) };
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

// The analysis copy of PDF bytes that are already stored, such as an
// attached file's original: inspected again as at upload, so the caps in
// force now apply.
export async function createAnalysisCopy(bytes: Uint8Array, param: string): Promise<AnalysisCopy> {
  return (await inspectPDF(bytes, param)).analysisCopy;
}

export type PDFLayout = { readonly pages: readonly PageLayout[] };

type PDFDocumentProxy = Awaited<ReturnType<typeof getDocumentProxy>>;
type PDFTextItems = Awaited<ReturnType<Awaited<ReturnType<PDFDocumentProxy['getPage']>>['getTextContent']>>['items'];

// pdfjs types a run's transform as any[]; Number makes it a number list.
function readTextRuns(items: PDFTextItems): TextRun[] {
  return items.flatMap((run) => ('str' in run ? [{ str: run.str, transform: run.transform.map(Number), width: run.width, height: run.height, hasEOL: run.hasEOL }] : []));
}

// Each page's text and displayed geometry, read with pdfjs (through
// unpdf) for text tags and anchors. pdfjs reads only an analysis copy,
// never a caller's bytes: its caps were measured on exactly these bytes,
// and pdfjs inflates without a cap (unit 0 spike). pdfjs detaches the
// buffer it is given, so it gets its own copy.
export async function readPDFLayout(copy: AnalysisCopy, param: string): Promise<PDFLayout> {
  let document: PDFDocumentProxy;
  try {
    document = await getDocumentProxy(copy.bytes.slice(), { verbosity: 0, disableFontFace: true, useSystemFonts: false, stopAtErrors: true });
  } catch {
    throw createParamError('ERR_PDF_UNPROCESSABLE', param);
  }
  try {
    const pages: PageLayout[] = [];
    for (let number = 1; number <= document.numPages; number += 1) {
      const page = await document.getPage(number);
      const content = await page.getTextContent();
      pages.push(buildPageLayout({ view: page.view, rotate: page.rotate }, readTextRuns(content.items)));
    }
    return { pages };
  } catch {
    throw createParamError('ERR_PDF_UNPROCESSABLE', param);
  } finally {
    await document.loadingTask.destroy();
  }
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
