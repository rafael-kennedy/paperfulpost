// Files at rest (api.md: POST /v1/files): the files row, the sealed
// objects behind it and behind a request (the caller's original, the
// stamped PDF, a returned scan), and the short-lived download links to
// them. Every stored PDF has its own data key with the file ID as the
// sealing subject and is stored only sealed. A file belongs to at most
// one request. Receiving a caller's PDF is src/uploads/.
import { and, eq, isNull } from 'drizzle-orm';
import type { Mode } from '@/accounts/accounts-shared';
import { createPublicID, createSignedValue, readSignedValue } from '@/crypto/crypto-contract';
import { createAppError, createParamError } from '@/errors/app-error';
import { z } from 'zod';
import { isUniqueViolation, type AppTransaction } from '@/database/database-contract';
import { filesTable } from '@/files/files-schema';
import type { InspectedPDF } from '@/pdf-worker/pdf-worker-contract';
import type { BlobStore } from '@/blobs/blobs-contract';
import { sealBytes, type DocumentSealingContext, type SealingContext, type VaultClient } from '@/vault/vault-contract';
import { readStreamBytes } from '@/bytes/bytes-contract';

// What reading or writing a stored object takes.
export type StoredObjectDeps = { readonly vault: VaultClient; readonly blobs: BlobStore };
// The caller's bytes, which are sealed and stored, their hash and size,
// which this Worker computes, and the page count the pdf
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
  // document (an upload) unless set; scan for a returned scan (the test
  // helper's fixture, the intake's result).
  readonly purpose?: 'document' | 'scan';
};

// A scan file (purpose scan) under its own key, its sealing bound to kind
// result_scan and its file ID. The caller inserts the row, as for an
// upload.
export async function sealAndStoreScan(deps: StoredObjectDeps, owner: { readonly accountID: string; readonly mode: Mode }, document: PreparedPDF): Promise<StoredFile> {
  const fileID = createPublicID('file');
  const key = await deps.vault.createDataKey({ ...owner, subjectID: fileID });
  const context: DocumentSealingContext = { ...owner, subjectID: fileID, ...key, document: { kind: 'result_scan', objectID: fileID } };
  const sealed = await sealBytes(deps.vault, context, document.bytes);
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
async function openFileObject(deps: StoredObjectDeps, context: SealingContext, at: { readonly objectKey: string; readonly kind: 'original' | 'skeleton' }): Promise<ReadableStream<Uint8Array>> {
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
export async function loadStoredPDF(deps: StoredObjectDeps, owner: { readonly accountID: string; readonly mode: Mode }, file: AttachableFile): Promise<Uint8Array> {
  return readStreamBytes(await openFileObject(deps, attachedSealing(owner, file), { objectKey: file.objectKey, kind: 'original' }));
}

// The skeleton bundle of a file stamped incrementally.
export async function loadSkeletonBundle(deps: StoredObjectDeps, owner: { readonly accountID: string; readonly mode: Mode }, file: AttachableFile & { readonly skeletonObjectKey: string }): Promise<Uint8Array> {
  return readStreamBytes(await openFileObject(deps, attachedSealing(owner, file), { objectKey: file.skeletonObjectKey, kind: 'skeleton' }));
}

// The caller's original as a stream, for an incremental download, which
// sends it before the tail.
export async function openOriginalPDF(deps: StoredObjectDeps, context: SealingContext, objectKey: string): Promise<ReadableStream<Uint8Array>> {
  return openFileObject(deps, context, { objectKey, kind: 'original' });
}

// The stamped PDF, sealed under the request's key, bound to kind
// "stamped" and its object key. Returns the key; the caller stores it in
// requests.stamped_object_key in its own transaction and removes the
// object if that transaction fails.
export async function sealAndStoreStampedPDF(deps: StoredObjectDeps, sealing: SealingContext, bytes: Uint8Array): Promise<string> {
  const objectKey = `documents/${sealing.mode}/${sealing.accountID}/${sealing.subjectID}/stamped`;
  const context: DocumentSealingContext = { ...sealing, document: { kind: 'stamped', objectID: objectKey } };
  const sealed = await sealBytes(deps.vault, context, bytes);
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
export async function removeStoredObjects(deps: Pick<StoredObjectDeps, 'blobs'>, objectKeys: readonly string[]): Promise<void> {
  for (const key of objectKeys) await deps.blobs.remove(key);
}

// The signer page's download button mints a 5-minute link to the files
// origin, signed with FILES_LINK_SIGNING_KEY
// so the files Worker needs no session. It names the request, its stamped
// object and the signer link generation it was minted under, and expires;
// the files Worker still re-checks that the request's links are live and
// that the generation is current (files_resolve_download), so a
// revocation, rotation included, also ends a link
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
export async function openStampedPDF(deps: StoredObjectDeps, context: SealingContext, objectKey: string): Promise<ReadableStream<Uint8Array>> {
  const sealed = await deps.blobs.getStream(objectKey);
  if (sealed === null) throw createAppError('ERR_NOT_FOUND');
  return deps.vault.openDocument({ ...context, document: { kind: 'stamped', objectID: objectKey } }, sealed);
}

// The dashboard's link to a request's returned scan, on the files origin
// (/r/{link}), signed with FILES_LINK_SIGNING_KEY. The files Worker
// re-reads the request (files_resolve_result_scan), so delete_data ends a
// link minted before it. The `t` field keeps it apart from a /d/ link.
const resultScanLinkSchema = z.object({ t: z.literal('result'), r: z.string().min(1).max(80), f: z.string().min(1).max(80), e: z.number().int() });
export type ResultScanLink = { readonly requestID: string; readonly fileID: string; readonly expiresAt: number };

export async function createResultScanPath(signingKey: string, link: ResultScanLink): Promise<string> {
  return `/r/${await createSignedValue(signingKey, { t: 'result', r: link.requestID, f: link.fileID, e: link.expiresAt })}`;
}

export async function readResultScanPath(signingKey: string, segment: string, now: Date): Promise<ResultScanLink | null> {
  const link = await readSignedValue(signingKey, segment, (raw) => resultScanLinkSchema.safeParse(raw).data ?? null);
  if (link === null || link.e <= now.getTime()) return null;
  return { requestID: link.r, fileID: link.f, expiresAt: link.e };
}

// A staff document view mints a 5-minute link to the files origin's staff
// door (/s/{link}), signed with STAFF_FILES_LINK_KEY, which only the staff
// and files Workers hold. It binds the intake, the scan page (null for the
// envelope image), the kind of view, the object and the staff member it
// was minted for; the files Worker re-derives the object from the intake
// and page rows and re-checks the claim at fetch time
// (files_resolve_staff_link), so a link ends with its task.
const STAFF_VIEW_KINDS = ['upload', 'envelope', 'scan', 'stamped'] as const;
export type StaffViewKind = (typeof STAFF_VIEW_KINDS)[number];
const staffLinkSchema = z.object({
  t: z.literal('staff'), i: z.string().min(1).max(80), p: z.number().int().nullable(), v: z.enum(STAFF_VIEW_KINDS), k: z.string().min(1).max(256),
  s: z.string().min(1).max(80), e: z.number().int(),
});
export type StaffLink = {
  readonly intakeID: string; readonly scanPage: number | null; readonly kind: StaffViewKind; readonly objectKey: string; readonly staffID: string;
  readonly expiresAt: number;
};

export async function createStaffLinkPath(signingKey: string, link: StaffLink): Promise<string> {
  return `/s/${await createSignedValue(signingKey, {
    t: 'staff', i: link.intakeID, p: link.scanPage, v: link.kind, k: link.objectKey, s: link.staffID, e: link.expiresAt,
  })}`;
}

// The link's fields, or null when its signature does not match, it is
// not a staff link, or it has expired.
export async function readStaffLinkPath(signingKey: string, segment: string, now: Date): Promise<StaffLink | null> {
  const link = await readSignedValue(signingKey, segment, (raw) => staffLinkSchema.safeParse(raw).data ?? null);
  if (link === null || link.e <= now.getTime()) return null;
  return { intakeID: link.i, scanPage: link.p, kind: link.v, objectKey: link.k, staffID: link.s, expiresAt: link.e };
}
