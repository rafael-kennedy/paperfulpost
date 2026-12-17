// Caller PDFs (api.md: POST /v1/files, or inline or by URL in create).
// The upload pipeline (plan 0002, Revision: streaming upload and
// incremental stamping) reads a caller's PDF, from a multipart part or a
// URL, once as it arrives and never holds it whole: this Worker counts its
// bytes, hashes them and keeps a copy only while it is at most 15 MB, and
// feeds the vault (sealed into R2) and the pdf Worker's survey in
// lockstep. The survey's verdict decides how the file is stamped: from its
// skeleton bundle (incremental), or from the kept copy by the full
// rewrite (whole), which takes files of at most 15 MB. Every stored PDF has its own data key with the file ID as the sealing
// subject, is sealed by the vault in chunks bound to kind "original" and
// the file ID, and is stored only sealed (R1-3, R1-4). A file belongs to
// at most one request.
import { createHash } from 'node:crypto';
import { and, eq, isNull } from 'drizzle-orm';
import type { Mode } from '@/accounts/accounts-shared';
import { createPublicID, createSignedValue, readSignedValue } from '@/crypto/crypto-contract';
import { AppError, createAppError, createParamError } from '@/errors/app-error';
import { safeFetchStream } from '@/fetch/fetch-contract';
import { fanOutStream } from '@/files/fan-out-stream';
import { regroupStream } from '@/files/regroup-stream';
import { MAX_PDF_BYTES, MAX_REWRITE_PDF_BYTES } from '@/files/files-shared';
import { z } from 'zod';
import { isUniqueViolation, type AppTransaction } from '@/database/database-contract';
import { filesTable } from '@/files/files-schema';
import type { InspectedPDF } from '@/pdf-worker/pdf-worker-contract';
import { readAPIKey, readOwnHosts, type APIContext, type APIDeps } from '@/server/api-context';
import { readUploadBody, type UploadBody } from '@/server/read-upload-body';
import type { DocumentSealingContext, SealingContext } from '@/vault/vault-contract';

export type PDFSource = { readonly received: ReceivedPDF } | { readonly url: string } | { readonly fileID: string };

// The file parameter: a file_ ID, an https URL we fetch once, or (in
// multipart) the PDF itself, already received as it streamed in.
export function readPDFSource(fileParam: string | undefined, received: ReceivedPDF | null, param: string): PDFSource {
  if (received !== null) {
    if (fileParam !== undefined) throw createParamError('ERR_INVALID_REQUEST', param);
    return { received };
  }
  if (fileParam === undefined) throw createParamError('ERR_PARAMETER_MISSING', param);
  if (/^file_[A-Za-z0-9]{1,64}$/u.test(fileParam)) return { fileID: fileParam };
  if (fileParam.startsWith('https://') || fileParam.startsWith('http://')) return { url: fileParam };
  throw createParamError('ERR_INVALID_REQUEST', param);
}

// The caller's bytes, which are sealed and stored, their hash and size,
// which this Worker computes (verify-11, V11-1), and the page count the pdf
// Worker found. Nothing in this Worker parses a caller's PDF.
type PDFFacts = InspectedPDF & { readonly sha256: string; readonly byteSize: number };
export type PreparedPDF = { readonly bytes: Uint8Array; readonly inspected: PDFFacts };

export type StoredFile = {
  readonly fileID: string;
  readonly objectKey: string;
  readonly skeletonObjectKey?: string | null;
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

// An uploaded PDF as a file to insert: the pipeline stored its objects
// (store-upload-stream.ts). The page count of a whole file is the pdf
// Worker's /inspect answer on the kept copy.
export async function toStoredFile(deps: APIDeps, received: ReceivedPDF, param: string): Promise<StoredFile> {
  if (received.stored === null) throw createAppError('ERR_INTERNAL');
  const pageCount = received.document.kind === 'incremental' ? received.document.pageCount : (await deps.pdf.inspectPDF(received.document.bytes, param)).pageCount;
  return { ...received.stored, inspected: { pageCount, sha256: received.sha256, byteSize: received.byteSize } };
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
    skeletonObjectKey: stored.skeletonObjectKey ?? null,
    sha256: stored.inspected.sha256, pageCount: stored.inspected.pageCount, byteSize: stored.inspected.byteSize,
    dataKeyWrapped: stored.dataKeyWrapped, keyVersion: stored.keyVersion, metadataSealed: stored.metadataSealed ?? null, createdAt: owner.now,
  });
}

export type AttachableFile = {
  readonly fileID: string;
  readonly pageCount: number;
  readonly objectKey: string;
  readonly skeletonObjectKey: string | null;
  readonly dataKeyWrapped: string;
  readonly keyVersion: number;
};

// An uploaded document file of this key's account and mode that no
// request uses yet. RLS hides every other account's files, so another
// account's file_ ID is simply not found.
export async function findAttachableFile(tx: AppTransaction, fileID: string, param: string): Promise<AttachableFile> {
  const rows = await tx.select({
    id: filesTable.id, pageCount: filesTable.pageCount, objectKey: filesTable.objectKey, skeletonObjectKey: filesTable.skeletonObjectKey,
    dataKeyWrapped: filesTable.dataKeyWrapped, keyVersion: filesTable.keyVersion,
  }).from(filesTable).where(and(eq(filesTable.id, fileID), eq(filesTable.purpose, 'document'), isNull(filesTable.deletedAt)));
  const row = rows[0];
  if (row === undefined) throw createParamError('ERR_NOT_FOUND', param);
  // A live file always has both (files_live_has_key; uploads store the object).
  if (row.objectKey === null || row.dataKeyWrapped === null) throw createAppError('ERR_INTERNAL');
  return {
    fileID: row.id, pageCount: row.pageCount, objectKey: row.objectKey, skeletonObjectKey: row.skeletonObjectKey, dataKeyWrapped: row.dataKeyWrapped, keyVersion: row.keyVersion,
  };
}

// A stored object of a file, opened through the vault as a stream.
async function openFileObject(deps: Pick<APIDeps, 'vault' | 'blobs'>, context: SealingContext, at: { readonly objectKey: string; readonly kind: 'original' | 'skeleton' }): Promise<ReadableStream<Uint8Array>> {
  const sealed = await deps.blobs.getStream(at.objectKey);
  if (sealed === null) throw createAppError('ERR_VAULT_OPEN_FAILED');
  return deps.vault.openDocument({ ...context, document: { kind: at.kind, objectID: context.subjectID } }, sealed);
}

function attachedSealing(owner: { readonly accountID: string; readonly mode: Mode }, file: AttachableFile): SealingContext {
  return { ...owner, subjectID: file.fileID, dataKeyWrapped: file.dataKeyWrapped, keyVersion: file.keyVersion };
}

// The plaintext of a stored original that takes the full rewrite (at most
// 15 MB, or 10 MB for files stored before the streaming revision). It
// passed inspectPDF, the inflate guard included, when it was uploaded,
// and the vault refuses any object that was changed since.
export async function loadStoredPDF(deps: APIDeps, owner: { readonly accountID: string; readonly mode: Mode }, file: AttachableFile): Promise<Uint8Array> {
  return collectStream(await openFileObject(deps, attachedSealing(owner, file), { objectKey: file.objectKey, kind: 'original' }));
}

// The skeleton bundle of a file stamped incrementally.
export async function loadSkeletonBundle(deps: APIDeps, owner: { readonly accountID: string; readonly mode: Mode }, file: AttachableFile & { readonly skeletonObjectKey: string }): Promise<Uint8Array> {
  return collectStream(await openFileObject(deps, attachedSealing(owner, file), { objectKey: file.skeletonObjectKey, kind: 'skeleton' }));
}

// The caller's original as a stream, for an incremental download, which
// sends it before the tail.
export async function openOriginalPDF(deps: Pick<APIDeps, 'vault' | 'blobs'>, context: SealingContext, objectKey: string): Promise<ReadableStream<Uint8Array>> {
  return openFileObject(deps, context, { objectKey, kind: 'original' });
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
  const sealed = await deps.blobs.getStream(objectKey);
  if (sealed === null) throw createAppError('ERR_NOT_FOUND');
  return deps.vault.openDocument({ ...context, document: { kind: 'stamped', objectID: objectKey } }, sealed);
}

// ---- the upload pipeline ----

type Owner = { readonly accountID: string; readonly mode: Mode };

export type ReceivedDocument =
  | { readonly kind: 'incremental'; readonly pageCount: number; readonly bundle: Uint8Array }
  | { readonly kind: 'whole'; readonly bytes: Uint8Array };

// The sealed objects of an uploaded file, under its own data key.
export type StoredUpload = {
  readonly fileID: string;
  readonly objectKey: string;
  readonly skeletonObjectKey: string | null;
  readonly dataKeyWrapped: string;
  readonly keyVersion: number;
};

export type ReceivedPDF = {
  // Of the caller's bytes, computed here (verify-11, V11-1).
  readonly sha256: string;
  readonly byteSize: number;
  readonly document: ReceivedDocument;
  // null for a quote, which stores nothing.
  readonly stored: StoredUpload | null;
};

type Meter = { total: number; readonly hash: ReturnType<typeof createHash>; kept: Uint8Array[] | null; failure: { readonly error: unknown } | null };

function countChunk(meter: Meter, chunk: Uint8Array, param: string): void {
  meter.total += chunk.length;
  if (meter.total > MAX_PDF_BYTES) throw createParamError('ERR_FILE_TOO_LARGE', param);
  meter.hash.update(chunk);
  if (meter.kept !== null) meter.kept.push(chunk);
  if (meter.total > MAX_REWRITE_PDF_BYTES) meter.kept = null;
}

// Counts, hashes and keeps the caller's bytes as they pass. A failure of
// the source (a malformed body, a URL that stops answering) or the size
// cap is recorded, so it is reported rather than what it caused
// downstream.
function meterStream(source: ReadableStream<Uint8Array>, param: string): { readonly meter: Meter; readonly stream: ReadableStream<Uint8Array> } {
  const meter: Meter = { total: 0, hash: createHash('sha256'), kept: [], failure: null };
  const reader = source.getReader();
  const stream = new ReadableStream<Uint8Array>({
    pull: async (controller) => {
      try {
        const next = await reader.read();
        if (next.done) {
          controller.close();
          return;
        }
        countChunk(meter, next.value, param);
        controller.enqueue(next.value);
      } catch (error) {
        meter.failure = { error };
        await reader.cancel().catch(() => undefined);
        throw error;
      }
    },
    cancel: async (reason) => reader.cancel(reason),
  }, { highWaterMark: 0 });
  return { meter, stream };
}

function joinChunks(chunks: readonly Uint8Array[], total: number): Uint8Array {
  const joined = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    joined.set(chunk, offset);
    offset += chunk.length;
  }
  return joined;
}

function objectKeyFor(owner: Owner, fileID: string): string {
  return `documents/${owner.mode}/${owner.accountID}/${fileID}`;
}

function fileSealing(owner: Owner, upload: Pick<StoredUpload, 'fileID' | 'dataKeyWrapped' | 'keyVersion'>): SealingContext {
  return { ...owner, subjectID: upload.fileID, dataKeyWrapped: upload.dataKeyWrapped, keyVersion: upload.keyVersion };
}

export function listUploadObjects(stored: StoredUpload | null): string[] {
  if (stored === null) return [];
  return stored.skeletonObjectKey === null ? [stored.objectKey] : [stored.objectKey, stored.skeletonObjectKey];
}

async function sealInto(deps: APIDeps, at: { readonly key: string; readonly context: DocumentSealingContext }, stream: ReadableStream<Uint8Array>): Promise<void> {
  await deps.blobs.putStream(at.key, await deps.vault.sealDocument(at.context, stream), 'application/octet-stream');
}

// The first error worth reporting: the size cap, then the survey's
// refusal, then a storage failure.
function pickFailure(meter: Meter, results: readonly PromiseSettledResult<unknown>[]): unknown {
  if (meter.failure !== null) return meter.failure.error;
  const refusals: unknown[] = [];
  for (const result of results) if (result.status === 'rejected') refusals.push(result.reason);
  return refusals.find((reason) => reason instanceof AppError && reason.status < 500) ?? refusals[0];
}

type Pending = { readonly owner: Owner; readonly fileID: string; readonly key: { readonly dataKeyWrapped: string; readonly keyVersion: number } };

async function readDocument(deps: APIDeps, stream: ReadableStream<Uint8Array>, at: { readonly pending: Pending | null; readonly param: string }) {
  const { meter, stream: metered } = meterStream(regroupStream(stream), at.param);
  const { pending } = at;
  const fanned = pending === null ? null : fanOutStream(metered, 2);
  const branches = fanned?.branches ?? [metered];
  const surveyed = branches[0];
  const stored = branches[1];
  if (surveyed === undefined) throw createAppError('ERR_INTERNAL');
  // A consumer that fails stops the other, which would otherwise wait for
  // it in lockstep.
  const stopOnFailure = async <T,>(work: Promise<T>): Promise<T> => work.catch(async (error: unknown) => {
    await fanned?.abort(error);
    throw error;
  });
  const store = async () => {
    if (pending === null || stored === undefined) return;
    const context: DocumentSealingContext = { ...fileSealing(pending.owner, { fileID: pending.fileID, ...pending.key }), document: { kind: 'original', objectID: pending.fileID } };
    await sealInto(deps, { key: objectKeyFor(pending.owner, pending.fileID), context }, stored);
  };
  const results = await Promise.allSettled([stopOnFailure(deps.pdf.surveyPDF(surveyed, at.param)), stopOnFailure(store())]);
  const [answer] = results;
  if (answer.status === 'rejected' || results[1].status === 'rejected' || meter.failure !== null) {
    return { failure: pickFailure(meter, results) } as const;
  }
  const kept = meter.kept === null ? null : joinChunks(meter.kept, meter.total);
  return { answer: answer.value, sha256: meter.hash.digest('hex'), byteSize: meter.total, kept } as const;
}

type Read = Exclude<Awaited<ReturnType<typeof readDocument>>, { readonly failure: unknown }>;

function decideDocument(read: Read, param: string): ReceivedDocument {
  const { answer } = read;
  if (answer.verdict === 'incremental') return { kind: 'incremental', pageCount: answer.inspected.pageCount, bundle: answer.bundle };
  if (answer.reason === 'encrypted') throw createParamError('ERR_PDF_ENCRYPTED', param);
  if (read.kept === null) throw createParamError('ERR_PDF_REWRITE_TOO_LARGE', param);
  return { kind: 'whole', bytes: read.kept };
}

async function storeSkeleton(deps: APIDeps, pending: Pending, bundle: Uint8Array): Promise<string> {
  const key = `${objectKeyFor(pending.owner, pending.fileID)}/skeleton`;
  const context: DocumentSealingContext = { ...fileSealing(pending.owner, { fileID: pending.fileID, ...pending.key }), document: { kind: 'skeleton', objectID: pending.fileID } };
  await sealInto(deps, { key, context }, new Response(new Uint8Array(bundle)).body ?? new ReadableStream());
  return key;
}

// Reads the PDF to its end and decides its document; with an owner, the
// sealed original (and an incremental file's skeleton) are stored under a
// new file ID and data key, and removed again if anything fails. The
// caller inserts the files row and removes the objects if that fails.
export async function receivePDF(deps: APIDeps, stream: ReadableStream<Uint8Array>, at: { readonly owner: Owner | null; readonly param: string }): Promise<ReceivedPDF> {
  const fileID = createPublicID('file');
  const pending = at.owner === null ? null : { owner: at.owner, fileID, key: await deps.vault.createDataKey({ ...at.owner, subjectID: fileID }) };
  const written: string[] = pending === null ? [] : [objectKeyFor(pending.owner, fileID)];
  try {
    const read = await readDocument(deps, stream, { pending, param: at.param });
    if ('failure' in read) throw read.failure;
    const document = decideDocument(read, at.param);
    return { sha256: read.sha256, byteSize: read.byteSize, document, stored: pending === null ? null : await finishStored(deps, { pending, document, written }) };
  } catch (error) {
    for (const key of written) await deps.blobs.remove(key);
    throw error;
  }
}

// The stored objects of a new file: an incremental file's skeleton is
// sealed and stored beside its original.
async function finishStored(deps: APIDeps, at: { readonly pending: Pending; readonly document: ReceivedDocument; readonly written: string[] }): Promise<StoredUpload> {
  const { pending, document } = at;
  const objectKey = objectKeyFor(pending.owner, pending.fileID);
  let skeletonObjectKey: string | null = null;
  if (document.kind === 'incremental') {
    at.written.push(`${objectKey}/skeleton`);
    skeletonObjectKey = await storeSkeleton(deps, pending, document.bundle);
  }
  return { fileID: pending.fileID, objectKey, skeletonObjectKey, ...pending.key };
}

// A PDF by URL: fetched once through the fetch guard, as a stream, into
// the same pipeline.
export async function receivePDFFromURL(deps: APIDeps, url: string, at: { readonly owner: Owner | null; readonly param: string }): Promise<ReceivedPDF> {
  try {
    const fetched = await safeFetchStream(url, { fetcher: deps.fetcher, ownHosts: readOwnHosts(deps), maxBytes: MAX_PDF_BYTES });
    if (fetched.truncated) throw createParamError('ERR_FILE_TOO_LARGE', at.param);
    if (fetched.status < 200 || fetched.status > 299) {
      await fetched.body.cancel();
      throw createParamError('ERR_URL_FETCH_FAILED', at.param);
    }
    return await receivePDF(deps, fetched.body, at);
  } catch (error) {
    if (error instanceof AppError && error.param === null && (error.code === 'ERR_URL_REFUSED' || error.code === 'ERR_URL_FETCH_FAILED')) {
      throw createParamError(error.code, at.param);
    }
    throw error;
  }
}

async function removeUpload(deps: APIDeps, received: ReceivedPDF): Promise<void> {
  for (const key of listUploadObjects(received.stored)) await deps.blobs.remove(key);
}

// A route's body with its PDF received as it streamed in; stored under a
// new file ID unless store is false (a quote).
export async function readPDFUploadBody<Schema extends z.ZodType>(c: APIContext, at: { readonly schema: Schema; readonly store: boolean }): Promise<UploadBody<z.infer<Schema>, ReceivedPDF>> {
  const deps = c.var.deps;
  const owner = at.store ? readAPIKey(c) : null;
  return readUploadBody(c, {
    schema: at.schema, maxUploadBytes: MAX_PDF_BYTES,
    receiveFile: async (stream) => receivePDF(deps, stream, { owner: owner === null ? null : { accountID: owner.accountID, mode: owner.mode }, param: 'file' }),
    discardFile: async (received) => removeUpload(deps, received),
  });
}

// Runs a route's work on an uploaded PDF. Work that starts owns the
// stored objects and removes them if it fails before they are committed;
// if it never starts (a replayed or refused Idempotency-Key), they are
// removed here.
export async function runWithUpload<T>(deps: APIDeps, received: ReceivedPDF | null, run: (claim: () => void) => Promise<T>): Promise<T> {
  const claim = { taken: false };
  try {
    return await run(() => {
      claim.taken = true;
    });
  } finally {
    if (!claim.taken && received !== null) await removeUpload(deps, received);
  }
}
