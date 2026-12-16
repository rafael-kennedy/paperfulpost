// Intake sequence step 1, Upload (plan 0002, unit 5p, R4-2): PDF, JPEG or
// PNG only, told apart by their first bytes, never by name or declared
// type; at most MAX_SCAN_BYTES in all and MAX_SCAN_PAGES pages or photos.
// A PDF's pages are counted by the pdf Worker, behind the same guard as an
// upload. Each file is sealed on arrival under a key of the intake's own
// (no account owns it yet) and stored; then the intake row is written. A
// refused upload stores nothing.
import { sql } from 'drizzle-orm';
import { createPublicID } from '@/crypto/crypto-contract';
import { queryRows } from '@/database/database-contract';
import { createParamError } from '@/errors/app-error';
import { runIntakeTransaction, type IntakeDeps } from '@/intake/intake-context';
import { MAX_SCAN_BYTES, MAX_SCAN_PAGES } from '@/intake/intake-shared';
import type { ScanKind } from '@/pdf-worker/pdf-worker-contract';
import type { DocumentSealingContext } from '@/vault/vault-contract';

export type IntakeSource = { readonly object_key: string; readonly kind: ScanKind; readonly pages: number };

const SIGNATURES: readonly { readonly kind: ScanKind; readonly bytes: readonly number[] }[] = [
  { kind: 'pdf', bytes: [0x25, 0x50, 0x44, 0x46, 0x2d] },
  { kind: 'jpeg', bytes: [0xff, 0xd8, 0xff] },
  { kind: 'png', bytes: [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a] },
];

// The file's kind by its magic bytes, or null (a ZIP, HTML or anything
// else).
export function sniffScanKind(bytes: Uint8Array): ScanKind | null {
  return SIGNATURES.find((signature) => signature.bytes.every((byte, index) => bytes[index] === byte))?.kind ?? null;
}

export function decodeUploadBase64(text: string): Uint8Array {
  try {
    return Uint8Array.from(atob(text), (character) => character.charCodeAt(0));
  } catch {
    throw createParamError('ERR_INVALID_REQUEST', 'files');
  }
}

// The intake's sealing subject: no account yet, test mode, its own ID.
export function intakeSealing(intake: { readonly intakeID: string; readonly dataKeyWrapped: string; readonly keyVersion: number }, objectKey: string): DocumentSealingContext {
  return {
    accountID: 'intake', mode: 'test', subjectID: intake.intakeID, dataKeyWrapped: intake.dataKeyWrapped, keyVersion: intake.keyVersion,
    document: { kind: 'intake_scan', objectID: objectKey },
  };
}

async function countPages(deps: IntakeDeps, kind: ScanKind, bytes: Uint8Array): Promise<number> {
  return kind === 'pdf' ? deps.pdf.countScanPages(bytes, 'files') : 1;
}

type CheckedFile = { readonly kind: ScanKind; readonly bytes: Uint8Array; readonly pages: number };

async function checkFiles(deps: IntakeDeps, files: readonly Uint8Array[]): Promise<CheckedFile[]> {
  if (files.reduce((sum, bytes) => sum + bytes.length, 0) > MAX_SCAN_BYTES) throw createParamError('ERR_FILE_TOO_LARGE', 'files');
  const checked: CheckedFile[] = [];
  for (const bytes of files) {
    const kind = sniffScanKind(bytes);
    if (kind === null) throw createParamError('ERR_UNSUPPORTED_MEDIA_TYPE', 'files');
    checked.push({ kind, bytes, pages: await countPages(deps, kind, bytes) });
  }
  if (checked.reduce((sum, file) => sum + file.pages, 0) > MAX_SCAN_PAGES) throw createParamError('ERR_FILE_TOO_LARGE', 'files');
  return checked;
}

async function collectStream(stream: ReadableStream<Uint8Array>): Promise<Uint8Array> {
  return new Uint8Array(await new Response(stream).arrayBuffer());
}

export async function openIntake(deps: IntakeDeps, files: readonly Uint8Array[]): Promise<string> {
  const checked = await checkFiles(deps, files);
  const intakeID = createPublicID('itk');
  const key = await deps.vault.createDataKey({ accountID: 'intake', mode: 'test', subjectID: intakeID });
  const sources: IntakeSource[] = [];
  try {
    for (const [index, file] of checked.entries()) {
      const objectKey = `intake/${intakeID}/${String(index)}`;
      const body = new Response(new Uint8Array(file.bytes)).body ?? new ReadableStream();
      const sealed = await collectStream(await deps.vault.sealDocument(intakeSealing({ intakeID, ...key }, objectKey), body));
      await deps.blobs.put(objectKey, sealed, 'application/octet-stream');
      sources.push({ object_key: objectKey, kind: file.kind, pages: file.pages });
    }
    const total = sources.reduce((sum, source) => sum + source.pages, 0);
    await runIntakeTransaction(deps, null, async (tx) => queryRows(tx,
      sql`select intake_open(${intakeID}, ${key.dataKeyWrapped}, ${key.keyVersion}, ${JSON.stringify(sources)}::jsonb, ${total})`));
  } catch (error) {
    for (const source of sources) await deps.blobs.remove(source.object_key);
    throw error;
  }
  return intakeID;
}
