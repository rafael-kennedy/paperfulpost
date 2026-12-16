// Intake sequence steps 2 to 5 (plan 0002, unit 5p, R4-2, R4-3, R4-5).
// Match: each crop is decoded here, and only a crop that decodes to
// exactly the text the browser claimed, a test page code, is looked up;
// anything else is a failed page. All crops of one call are matched in
// one transaction: if they, with the intake's earlier pages, name more
// than one request, the whole call rolls back, nothing is written, and
// the intake is discarded with the list of requests found. Typed hint:
// only within the request the intake already matched, or the sr_ ID typed
// with it. Received: the first match moves the request to processing /
// received through the shared transition.
import { sql } from 'drizzle-orm';
import { z } from 'zod';
import { computeSHA256Hex } from '@/crypto/crypto-contract';
import { queryRows, type AppTransaction } from '@/database/database-contract';
import { createAppError, createParamError } from '@/errors/app-error';
import type { RecordedEvent } from '@/events/events-contract';
import { MAX_PDF_PAGES } from '@/files/files-shared';
import { runIntakeTransaction, type IntakeDeps } from '@/intake/intake-context';
import { decodeUploadBase64 } from '@/intake/open-intake';
import { normalizeHint, readTestPageCode, type Crop } from '@/intake/intake-shared';
import { selectIntake, type IntakeRow } from '@/intake/read-intake';
import { checkCropSize } from '@/intake/decode-qr-crop';
import { hashPageCode, hashPageHint, transitionSignatureRequest } from '@/requests/requests-contract';
import { enqueueOutboxRows } from '@/webhooks/webhooks-contract';

const statusRowSchema = z.object({ status: z.string(), status_detail: z.string().nullable() });
const matchRowSchema = z.object({ matched_request_id: z.string(), matched_page: z.number().int(), recorded: z.boolean() });

type CropPlace = { readonly source: number; readonly page: number };
type DecodedCrop = CropPlace & { readonly codeHMAC: string; readonly cropSHA256: string };

// The crop's code as the server decodes it, or null for a failed page. A
// crop that is not a PNG within the size cap is refused (verify-20, V20-3).
async function decodeCrop(deps: IntakeDeps, crop: Crop): Promise<DecodedCrop | null> {
  const png = decodeUploadBase64(crop.png_base64);
  checkCropSize(png);
  const texts = await deps.decodeQR(png).catch(() => []);
  const text = texts.length === 1 ? texts[0] : undefined;
  const code = text === undefined ? null : readTestPageCode(text);
  if (code === null || text !== crop.claimed_text) return null;
  return { source: crop.source, page: crop.page, codeHMAC: await hashPageCode(deps.secrets.pageCodePepper, code), cropSHA256: await computeSHA256Hex(png) };
}

// A crop's scan page (1-based across every file, in upload order), from
// the page counts the server took at upload (verify-20, V20-4). A file or
// page the intake does not have is refused.
function numberScanPage(intake: IntakeRow, place: CropPlace): number {
  const source = intake.sources[place.source];
  if (source === undefined || place.page > source.pages) throw createParamError('ERR_INVALID_REQUEST', 'crops');
  return intake.sources.slice(0, place.source).reduce((sum, earlier) => sum + earlier.pages, 0) + place.page;
}

// Moves the intake's request to processing / received unless it is there
// already (step 5).
async function markReceived(tx: AppTransaction, deps: IntakeDeps, match: { readonly requestID: string; readonly method: 'qr' | 'manual_code' }): Promise<RecordedEvent[]> {
  const { requestID } = match;
  const row = (await queryRows(tx, sql`select status, status_detail from requests where id = ${requestID}`))[0];
  const found = row === undefined ? undefined : statusRowSchema.parse(row);
  if (found === undefined || (found.status === 'processing' && found.status_detail === 'received')) return [];
  return [await transitionSignatureRequest(tx, deps, {
    requestID, status: 'processing', statusDetail: 'received', outcome: null, source: 'intake', custody: { match_method: match.method },
  })];
}

// The crops' answer: the scan pages whose crop did not decode to a test
// page code, or, when the pages named more than one request (step 4), the
// requests found; the intake was then discarded and nothing recorded.
export type MatchAnswer = { readonly kind: 'matched'; readonly failed: readonly number[] } | { readonly kind: 'refused'; readonly requests: readonly string[] };

type CropCall = { readonly decoded: readonly DecodedCrop[]; readonly failed: readonly CropPlace[]; readonly found: Set<string> };
type Recorded = { readonly events: RecordedEvent[]; readonly failed: number[] };

async function recordCrops(tx: AppTransaction, deps: IntakeDeps, call: CropCall): Promise<Recorded> {
  const { decoded, found } = call;
  const intake = await selectIntake(tx);
  const failed = call.failed.map((place) => numberScanPage(intake, place));
  const pages = decoded.map((crop) => ({ crop, scanPage: numberScanPage(intake, crop) }));
  if (intake.request_id !== null) found.add(intake.request_id);
  let refused = false;
  for (const { crop, scanPage } of pages) {
    const row = (await queryRows(tx, sql`select * from intake_match(${scanPage}, ${crop.codeHMAC}, ${crop.cropSHA256})`))[0];
    if (row === undefined) continue;
    const match = matchRowSchema.parse(row);
    found.add(match.matched_request_id);
    refused ||= !match.recorded;
  }
  if (refused || found.size > 1) throw createAppError('ERR_TRANSITION_INVALID');
  const requestID = [...found][0];
  return { events: requestID === undefined ? [] : await markReceived(tx, deps, { requestID, method: 'qr' }), failed };
}

export async function discardIntake(deps: IntakeDeps, intakeID: string): Promise<void> {
  const keys = await runIntakeTransaction(deps, intakeID, async (tx) => queryRows(tx, sql`select object_key from intake_discard()`));
  for (const row of keys) await deps.blobs.remove(z.object({ object_key: z.string() }).parse(row).object_key);
}

export async function matchCrops(deps: IntakeDeps, intakeID: string, crops: readonly Crop[]): Promise<MatchAnswer> {
  const decoded: DecodedCrop[] = [];
  const failed: CropPlace[] = [];
  for (const crop of crops) {
    const result = await decodeCrop(deps, crop);
    if (result === null) failed.push({ source: crop.source, page: crop.page });
    else decoded.push(result);
  }
  // runInTransaction rethrows every error as an AppError, so the requests
  // found are kept here rather than on the error.
  const found = new Set<string>();
  let recorded: Recorded;
  try {
    recorded = await runIntakeTransaction(deps, intakeID, async (tx) => recordCrops(tx, deps, { decoded, failed, found }));
  } catch (error) {
    if (found.size < 2) throw error;
    await discardIntake(deps, intakeID);
    return { kind: 'refused', requests: [...found] };
  }
  await enqueueOutboxRows(deps.queue, recorded.events.map((event) => event.outboxID));
  return { kind: 'matched', failed: recorded.failed };
}

// Every page number a request can have, and the page after the last (an
// unbranded request's return sheet reference).
const HINT_PAGES = Array.from({ length: MAX_PDF_PAGES + 1 }, (_unused, index) => index + 1);

export async function matchHint(deps: IntakeDeps, intakeID: string, typed: { readonly scanPage: number; readonly hint: string; readonly requestID: string | null }): Promise<boolean> {
  const hint = normalizeHint(typed.hint);
  if (hint === null) throw createParamError('ERR_INVALID_REQUEST', 'hint');
  const hmacs = await Promise.all(HINT_PAGES.map(async (page) => hashPageHint(deps.secrets.pageCodePepper, { hint, page })));
  const recorded = await runIntakeTransaction(deps, intakeID, async (tx) => {
    const row = (await queryRows(tx, sql`select * from intake_match_hint(${typed.scanPage}, ${typed.requestID}, string_to_array(${hmacs.join(',')}, ','))`))[0];
    if (row === undefined) return null;
    const match = matchRowSchema.parse(row);
    return match.recorded ? markReceived(tx, deps, { requestID: match.matched_request_id, method: 'manual_code' }) : null;
  });
  if (recorded === null) return false;
  await enqueueOutboxRows(deps.queue, recorded.map((event) => event.outboxID));
  return true;
}
