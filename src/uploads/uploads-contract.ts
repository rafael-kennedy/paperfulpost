// Receiving a caller's PDF (api.md: POST /v1/files, or inline or by URL
// in create). The upload pipeline reads the PDF, from a multipart part
// or a URL, once as it arrives and never holds it whole: this Worker
// counts its bytes, hashes them and keeps a copy only while it is at
// most 15 MB, and feeds the vault (sealed into R2) and the pdf Worker's
// survey in lockstep. The survey's verdict decides how the file is
// stamped: from its skeleton bundle (incremental), or from the kept copy
// by the full rewrite (whole), which takes files of at most 15 MB. The
// original is sealed by the vault in chunks bound to kind "original" and
// the file ID, under the file's own data key. What happens to a stored
// file afterwards is src/files/.
import { createHash } from 'node:crypto';
import type { Mode } from '@/accounts/accounts-shared';
import { createPublicID } from '@/crypto/crypto-contract';
import { AppError, createAppError, createParamError } from '@/errors/app-error';
import { safeFetchStream } from '@/fetch/fetch-contract';
import { fanOutStream } from '@/uploads/fan-out-stream';
import { regroupStream } from '@/uploads/regroup-stream';
import { MAX_PDF_BYTES, MAX_REWRITE_PDF_BYTES } from '@/files/files-shared';
import { z } from 'zod';
import type { StoredFile } from '@/files/files-contract';
import { readAPIKey, readOwnHosts, type APIContext, type APIDeps } from '@/api-kit/api-context';
import { readUploadBody, type UploadBody } from '@/api-kit/read-upload-body';
import { type DocumentSealingContext, type SealingContext } from '@/vault/vault-contract';
import { concatBytes } from '@/bytes/bytes-contract';
import { streamBytes } from '@/bytes/bytes-contract';

// What the upload pipeline takes: storage, the pdf Worker's survey, and the
// guarded fetch for a file sent by URL.
export type UploadDeps = Pick<APIDeps, 'vault' | 'blobs' | 'pdf' | 'fetcher' | 'origins'>;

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

// An uploaded PDF as a file to insert: the upload pipeline (receivePDF,
// below) stored its objects. The page count of a whole file is the pdf
// Worker's /inspect answer on the kept copy.
export async function toStoredFile(deps: Pick<UploadDeps, 'pdf'>, received: ReceivedPDF, param: string): Promise<StoredFile> {
  if (received.stored === null) throw createAppError('ERR_INTERNAL');
  const pageCount = received.document.kind === 'incremental' ? received.document.pageCount : (await deps.pdf.inspectPDF(received.document.bytes, param)).pageCount;
  return { ...received.stored, inspected: { pageCount, sha256: received.sha256, byteSize: received.byteSize } };
}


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

async function sealInto(deps: UploadDeps, at: { readonly key: string; readonly context: DocumentSealingContext }, stream: ReadableStream<Uint8Array>): Promise<void> {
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

async function readDocument(deps: UploadDeps, stream: ReadableStream<Uint8Array>, at: { readonly pending: Pending | null; readonly param: string }) {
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
  const kept = meter.kept === null ? null : concatBytes(meter.kept);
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

async function storeSkeleton(deps: UploadDeps, pending: Pending, bundle: Uint8Array): Promise<string> {
  const key = `${objectKeyFor(pending.owner, pending.fileID)}/skeleton`;
  const context: DocumentSealingContext = { ...fileSealing(pending.owner, { fileID: pending.fileID, ...pending.key }), document: { kind: 'skeleton', objectID: pending.fileID } };
  await sealInto(deps, { key, context }, streamBytes(bundle));
  return key;
}

// Reads the PDF to its end and decides its document; with an owner, the
// sealed original (and an incremental file's skeleton) are stored under a
// new file ID and data key, and removed again if anything fails. The
// caller inserts the files row and removes the objects if that fails.
async function receivePDF(deps: UploadDeps, stream: ReadableStream<Uint8Array>, at: { readonly owner: Owner | null; readonly param: string }): Promise<ReceivedPDF> {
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
async function finishStored(deps: UploadDeps, at: { readonly pending: Pending; readonly document: ReceivedDocument; readonly written: string[] }): Promise<StoredUpload> {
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
export async function receivePDFFromURL(deps: UploadDeps, url: string, at: { readonly owner: Owner | null; readonly param: string }): Promise<ReceivedPDF> {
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

async function removeUpload(deps: Pick<UploadDeps, 'blobs'>, received: ReceivedPDF): Promise<void> {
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
export async function runWithUpload<T>(deps: Pick<UploadDeps, 'blobs'>, received: ReceivedPDF | null, run: (claim: () => void) => Promise<T>): Promise<T> {
  const claim = { taken: false };
  try {
    return await run(() => {
      claim.taken = true;
    });
  } finally {
    if (!claim.taken && received !== null) await removeUpload(deps, received);
  }
}
