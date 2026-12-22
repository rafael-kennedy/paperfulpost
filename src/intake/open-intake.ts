// Pickup and Open, the first two steps of an intake. A pickup is logged
// with its box and envelope count. Opening one envelope takes its image
// and its contents: PDF, JPEG or PNG only, told apart by their first
// bytes, never by name or declared type; at most MAX_SCAN_BYTES in all and
// MAX_SCAN_PAGES pages or photos. A PDF's pages are counted by the pdf
// Worker, behind the same guard as an upload. Each file is sealed on
// arrival under a key of the intake's own (no account owns it yet, so the
// key names no mode) and stored; then the intake row is written. A
// refused upload stores nothing.
import { sql } from 'drizzle-orm';
import { DAY } from '@/clock/clock-contract';
import { computeSHA256Hex, createPublicID } from '@/crypto/crypto-contract';
import { queryRows } from '@/database/database-contract';
import { putDeadlineMarker } from '@/deadlines/deadlines-contract';
import { createParamError } from '@/errors/app-error';
import { MAX_SCAN_BYTES, MAX_SCAN_PAGES, sniffScanKind, type OpenBody } from '@/intake/intake-shared';
import type { ScanKind } from '@/pdf-worker/pdf-worker-contract';
import { runStaffTransaction, type StaffCall } from '@/staff/staff-contract';
import { sealBytes, type DocumentSealingContext, type VaultContext } from '@/vault/vault-contract';

type IntakeSource = { readonly object_key: string; readonly kind: ScanKind; readonly pages: number };
type IntakeKey = { readonly intakeID: string; readonly dataKeyWrapped: string; readonly keyVersion: number };

export function decodeUploadBase64(text: string, param: string): Uint8Array {
  try {
    return Uint8Array.from(atob(text), (character) => character.charCodeAt(0));
  } catch {
    throw createParamError('ERR_INVALID_REQUEST', param);
  }
}

// The intake's sealing subject: no account and no mode yet, its own ID.
function intakeVaultContext(intake: IntakeKey): VaultContext {
  return { accountID: 'intake', mode: 'none', subjectID: intake.intakeID, dataKeyWrapped: intake.dataKeyWrapped, keyVersion: intake.keyVersion };
}

export function intakeSealing(intake: IntakeKey, objectKey: string): DocumentSealingContext {
  return { ...intakeVaultContext(intake), document: { kind: 'intake_scan', objectID: objectKey } };
}

export async function logPickup(call: StaffCall, body: { readonly box: string; readonly envelope_count: number }): Promise<string> {
  const pickupID = createPublicID('pku');
  const pickedUpAt = call.deps.clock.now().toISOString();
  await runStaffTransaction(call.deps, call.login, async (tx) => queryRows(tx,
    sql`select staff_pickup_log(${pickupID}, ${body.box}, ${body.envelope_count}, ${pickedUpAt}::timestamptz)`));
  return pickupID;
}

type CheckedFile = { readonly kind: ScanKind; readonly bytes: Uint8Array; readonly pages: number };

async function checkFiles(call: StaffCall, files: readonly Uint8Array[]): Promise<CheckedFile[]> {
  if (files.reduce((sum, bytes) => sum + bytes.length, 0) > MAX_SCAN_BYTES) throw createParamError('ERR_FILE_TOO_LARGE', 'files');
  const checked: CheckedFile[] = [];
  for (const bytes of files) {
    const kind = sniffScanKind(bytes);
    if (kind === null) throw createParamError('ERR_UNSUPPORTED_MEDIA_TYPE', 'files');
    checked.push({ kind, bytes, pages: kind === 'pdf' ? await call.deps.pdf.countScanPages(bytes, 'files') : 1 });
  }
  if (checked.reduce((sum, file) => sum + file.pages, 0) > MAX_SCAN_PAGES) throw createParamError('ERR_FILE_TOO_LARGE', 'files');
  return checked;
}

// The envelope image: one JPEG or PNG photo, or a one-page PDF.
async function checkEnvelope(call: StaffCall, bytes: Uint8Array): Promise<void> {
  const kind = sniffScanKind(bytes);
  if (kind === null) throw createParamError('ERR_UNSUPPORTED_MEDIA_TYPE', 'envelope');
  if (bytes.length > MAX_SCAN_BYTES || (kind === 'pdf' && (await call.deps.pdf.countScanPages(bytes, 'envelope')) !== 1)) {
    throw createParamError('ERR_FILE_TOO_LARGE', 'envelope');
  }
}

type Stored = { readonly objectKey: string; readonly sha256: string };

async function sealAndStore(call: StaffCall, key: IntakeKey, file: { readonly objectKey: string; readonly bytes: Uint8Array }): Promise<Stored> {
  const sealed = await sealBytes(call.deps.vault, intakeSealing(key, file.objectKey), file.bytes);
  await call.deps.blobs.put(file.objectKey, sealed, 'application/octet-stream');
  return { objectKey: file.objectKey, sha256: await computeSHA256Hex(file.bytes) };
}

async function sealReturnAddress(call: StaffCall, key: IntakeKey, address: OpenBody['return_address']): Promise<string | null> {
  if (address === null) return null;
  const sealed = await call.deps.vault.sealFields(intakeVaultContext(key), { return_address: JSON.stringify(address) });
  return sealed['return_address'] ?? null;
}

const UNFINISHED_RETENTION_MS = 90 * DAY;

export async function openIntake(call: StaffCall, body: OpenBody): Promise<string> {
  const envelope = decodeUploadBase64(body.envelope.data_base64, 'envelope');
  await checkEnvelope(call, envelope);
  const checked = await checkFiles(call, body.files.map((file) => decodeUploadBase64(file.data_base64, 'files')));
  const intakeID = createPublicID('itk');
  const key = { intakeID, ...(await call.deps.vault.createDataKey({ accountID: 'intake', mode: 'none', subjectID: intakeID })) };
  const stored: Stored[] = [];
  try {
    const sources: IntakeSource[] = [];
    for (const [index, file] of checked.entries()) {
      stored.push(await sealAndStore(call, key, { objectKey: `intake/${intakeID}/${String(index)}`, bytes: file.bytes }));
      sources.push({ object_key: `intake/${intakeID}/${String(index)}`, kind: file.kind, pages: file.pages });
    }
    const image = await sealAndStore(call, key, { objectKey: `intake/${intakeID}/envelope`, bytes: envelope });
    stored.push(image);
    const sealedEnvelope = {
      object_key: image.objectKey, data_key_wrapped: key.dataKeyWrapped, key_version: key.keyVersion, postmark_date: body.postmark_date,
      postmark_text: body.postmark_text, postage_kind: body.postage_kind, return_address_sealed: await sealReturnAddress(call, key, body.return_address),
    };
    const hashes = { envelope: image.sha256, sources: stored.slice(0, -1).map((file) => file.sha256) };
    // A scan never finished is deleted 90 days after arrival
    // (app_intake_upload_due).
    const now = call.deps.clock.now();
    await putDeadlineMarker(call.deps.deadlines, { dueAt: new Date(now.getTime() + UNFINISHED_RETENTION_MS), granularity: 'hour' }, now);
    await runStaffTransaction(call.deps, call.login, async (tx) => queryRows(tx, sql`select staff_intake_open(${intakeID}, ${body.pickup_id},
      ${JSON.stringify(sealedEnvelope)}::jsonb, ${JSON.stringify(sources)}::jsonb, ${JSON.stringify(hashes)}::jsonb)`));
  } catch (error) {
    for (const file of stored) await call.deps.blobs.remove(file.objectKey);
    throw error;
  }
  return intakeID;
}
