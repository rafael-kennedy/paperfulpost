// Match, the receiver's part of the scan step. Each crop is decoded here,
// and only a crop that decodes to exactly the text the browser claimed, a
// page code, is looked up, in the mode its prefix names (PT test, PL
// live); anything else is a failed page. A test-mode code is logged as a
// test page and shredded; a page an earlier envelope brought is a
// duplicate. A typed hint matches only within the sr_ ID typed with it or
// the one request the intake's pages already name. Finishing the scan
// sends an intake with no match to the unmatched list, one with pages of
// more than one account or mode to a verifier's split review, and splits
// any other at once.
import { sql } from 'drizzle-orm';
import { z } from 'zod';
import { DAY } from '@/clock/clock-contract';
import { computeSHA256Hex } from '@/crypto/crypto-contract';
import { queryRows } from '@/database/database-contract';
import { putDeadlineMarker } from '@/deadlines/deadlines-contract';
import { createParamError } from '@/errors/app-error';
import { MAX_PDF_PAGES } from '@/files/files-shared';
import { checkCropSize } from '@/intake/decode-qr-crop';
import { decodeUploadBase64 } from '@/intake/open-intake';
import { normalizeHint, readPageCode, type Crop, type IntakeAnswer } from '@/intake/intake-shared';
import { readIntake } from '@/intake/read-intake';
import { splitIntake } from '@/intake/split-intake';
import { hashPageCode, hashPageHint } from '@/requests/requests-contract';
import { runStaffTransaction, type StaffCall } from '@/staff/staff-contract';

type CropPlace = { readonly source: number; readonly page: number };
type DecodedCrop = CropPlace & { readonly mode: 'test' | 'live'; readonly codeHMAC: string; readonly cropSHA256: string };

// The crop's code as the server decodes it, or null for a failed page. A
// crop that is not a PNG within the size cap is refused.
async function decodeCrop(call: StaffCall, crop: Crop): Promise<DecodedCrop | null> {
  const png = decodeUploadBase64(crop.png_base64, 'crops');
  checkCropSize(png);
  const texts = await call.deps.decodeQR(png).catch(() => []);
  const text = texts.length === 1 ? texts[0] : undefined;
  const found = text === undefined ? null : readPageCode(text);
  if (found === null || text !== crop.claimed_text) return null;
  return {
    source: crop.source, page: crop.page, mode: found.mode,
    codeHMAC: await hashPageCode(call.deps.secrets.pageCodePepper, found.code), cropSHA256: await computeSHA256Hex(png),
  };
}

// A crop's scan page (1-based across every file, in upload order), from
// the page counts the server took at upload. A file or page the intake
// does not have is refused.
function numberScanPage(sourcePages: readonly number[], place: CropPlace): number {
  const pages = sourcePages[place.source];
  if (pages === undefined || place.page > pages) throw createParamError('ERR_INVALID_REQUEST', 'crops');
  return sourcePages.slice(0, place.source).reduce((sum, earlier) => sum + earlier, 0) + place.page;
}

export type MatchAnswer = IntakeAnswer & { readonly failed: readonly number[] };

export async function matchCrops(call: StaffCall, intakeID: string, crops: readonly Crop[]): Promise<MatchAnswer> {
  const { source_pages: sourcePages } = await readIntake(call, intakeID);
  const decoded: DecodedCrop[] = [];
  const failed: number[] = [];
  for (const crop of crops) {
    const result = await decodeCrop(call, crop);
    if (result === null) failed.push(numberScanPage(sourcePages, crop));
    else decoded.push(result);
  }
  await runStaffTransaction(call.deps, call.login, async (tx) => {
    for (const crop of decoded) {
      const scanPage = numberScanPage(sourcePages, crop);
      await queryRows(tx, sql`select * from staff_intake_match(${intakeID}, ${scanPage}, ${crop.codeHMAC}, ${crop.mode}, ${crop.cropSHA256})`);
    }
  });
  return { ...(await readIntake(call, intakeID)), failed };
}

// Every page number a request can have, and the page after the last (an
// unbranded request's return sheet reference).
const HINT_PAGES = Array.from({ length: MAX_PDF_PAGES + 1 }, (_unused, index) => index + 1);

type TypedHint = { readonly scanPage: number; readonly hint: string; readonly requestID: string | null };

export async function matchHint(call: StaffCall, intakeID: string, typed: TypedHint): Promise<boolean> {
  const hint = normalizeHint(typed.hint);
  if (hint === null) throw createParamError('ERR_INVALID_REQUEST', 'hint');
  const hmacs = await Promise.all(HINT_PAGES.map(async (page) => hashPageHint(call.deps.secrets.pageCodePepper, { hint, page })));
  const rows = await runStaffTransaction(call.deps, call.login, async (tx) => queryRows(tx,
    sql`select * from staff_intake_match_hint(${intakeID}, ${typed.scanPage}, ${typed.requestID}, string_to_array(${hmacs.join(',')}, ','))`));
  return rows.length > 0;
}

const SCAN_OUTCOMES = ['split', 'split_review', 'unmatched'] as const;

// An envelope that matched no page keeps its scan 90 days from arrival.
const UNMATCHED_RETENTION_MS = 90 * DAY;

export async function finishScan(call: StaffCall, intakeID: string): Promise<(typeof SCAN_OUTCOMES)[number]> {
  const { outcome } = await runStaffTransaction(call.deps, call.login, async (tx) => {
    const finished = z.object({ outcome: z.enum(SCAN_OUTCOMES) }).parse((await queryRows(tx, sql`select staff_intake_finish_scan(${intakeID}) as outcome`))[0]);
    const now = call.deps.clock.now();
    if (finished.outcome === 'unmatched') await putDeadlineMarker(call.deps.deadlines, { dueAt: new Date(now.getTime() + UNMATCHED_RETENTION_MS), granularity: 'hour' }, now);
    return finished;
  });
  if (outcome === 'split') await splitIntake(call, intakeID);
  return outcome;
}
