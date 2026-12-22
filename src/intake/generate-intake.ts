import { POSTAGE_KINDS, type intakePagesTable, type intakesTable } from '@/intake/intake-schema';
import type { Rng } from '@/seed/create-rng';
import { generateHex, generateOpaqueText, generateTypedID } from '@/seed/generate-random-text';
import { daysAfterSeed } from '@/seed/seed-instant';

export type IntakeRow = typeof intakesTable.$inferInsert & { readonly id: string };
export type IntakePageRow = typeof intakePagesTable.$inferInsert;

const SOURCE_KINDS = ['pdf', 'jpeg', 'png'] as const;
const PLANTS = ['LOUISVILLE KY 400', 'LEXINGTON KY 405', 'CINCINNATI OH 452', 'ANCHORAGE AK 995', 'SAN JUAN PR 009'];

// An envelope a receiver opened from a pickup and is still scanning, held
// by them: its contents (one scanned PDF, or a few photos) and its
// envelope image, sealed under its own key, nothing matched yet. Without
// a pickup or receiver it is an older dev intake's row.
export function generateIntake(overrides: Partial<IntakeRow>, rng: Rng): IntakeRow {
  const id = generateTypedID(rng, 'itk');
  const kind = rng.pick(SOURCE_KINDS);
  const files = kind === 'pdf' ? 1 : rng.integer(1, 6);
  const pagesEach = kind === 'pdf' ? rng.integer(1, 12) : 1;
  const sources = Array.from({ length: files }, (_unused, index) => ({ object_key: `intake/${id}/${String(index + 1)}`, kind, pages: pagesEach }));
  const createdAt = daysAfterSeed(-rng.integer(0, 2));
  const staffID = overrides.receivedBy ?? null;
  return {
    id,
    state: 'open',
    pickupID: null,
    dataKeyWrapped: generateOpaqueText(rng, 80),
    keyVersion: 1,
    sources,
    scanPageCount: files * pagesEach,
    envelopeObjectKey: rng.chance(0.9) ? `intake/${id}/envelope` : null,
    postmarkDate: rng.chance(0.8) ? createdAt.toISOString().slice(0, 10) : null,
    postmarkText: rng.chance(0.7) ? rng.pick(PLANTS) : null,
    postageKind: rng.pick(POSTAGE_KINDS),
    returnAddressSealed: rng.chance(0.6) ? generateOpaqueText(rng, 120) : null,
    receivedBy: staffID,
    assignedTo: staffID,
    assignedAt: staffID === null ? null : createdAt,
    scannedAt: null,
    uploadDeleteDue: null,
    createdAt,
    closedAt: null,
    ...overrides,
  };
}

// Split: every request's derived scan is made and the upload is gone (or
// due to go); the envelope image and the key stay. No one holds it.
export function generateSplitIntake(overrides: Partial<IntakeRow>, rng: Rng): IntakeRow {
  const split = daysAfterSeed(-rng.integer(0, 2));
  const gone = rng.chance(0.8);
  return generateIntake({
    state: 'split', assignedTo: null, assignedAt: null, scannedAt: split, ...(gone ? { sources: [] } : { uploadDeleteDue: split }), ...overrides,
  }, rng);
}

// Unmatched: no page code read; it waits for the unmatched search with
// its upload, unclaimed.
export function generateUnmatchedIntake(overrides: Partial<IntakeRow>, rng: Rng): IntakeRow {
  return generateIntake({ state: 'unmatched', assignedTo: null, assignedAt: null, scannedAt: daysAfterSeed(-rng.integer(0, 60)), ...overrides }, rng);
}

// A closed intake: nothing of it is stored any more, so its key is gone.
export function generateClosedIntake(overrides: Partial<IntakeRow>, rng: Rng): IntakeRow {
  return generateIntake({
    state: rng.pick(['completed', 'missing_page', 'discarded'] as const), dataKeyWrapped: null, sources: [], envelopeObjectKey: null,
    assignedTo: null, assignedAt: null, closedAt: daysAfterSeed(0), ...overrides,
  }, rng);
}

// A matched page, from its QR code (with the crop's hash) or a typed hint.
export function generateIntakePage(overrides: Partial<IntakePageRow> & { readonly intakeID: string; readonly requestID: string }, rng: Rng): IntakePageRow {
  const byCode = rng.chance(0.85);
  return {
    scanPage: rng.integer(1, 12),
    page: rng.integer(1, 12),
    matchMethod: byCode ? 'qr' : 'manual_code',
    cropSHA256: byCode ? generateHex(rng, 64) : null,
    derivedScanFileID: null,
    duplicate: false,
    testPage: false,
    shredDue: null,
    contentResult: null,
    contentCheckedBy: null,
    createdAt: daysAfterSeed(0),
    ...overrides,
  };
}

// A page of a derived scan the verifier compared with our stamped page,
// which mostly matches.
export function generateCheckedIntakePage(
  overrides: Partial<IntakePageRow> & { readonly intakeID: string; readonly requestID: string; readonly contentCheckedBy: string },
  rng: Rng,
): IntakePageRow {
  return generateIntakePage({ contentResult: rng.chance(0.9) ? 'matches' : 'differs', ...overrides }, rng);
}

// A test-mode code's page: logged, never scanned into a derived scan, its
// paper due for shredding at once.
export function generateTestIntakePage(overrides: Partial<IntakePageRow> & { readonly intakeID: string; readonly requestID: string }, rng: Rng): IntakePageRow {
  return generateIntakePage({ testPage: true, shredDue: daysAfterSeed(0), ...overrides }, rng);
}

// A page already received in an earlier envelope: kept as a scan only, its
// paper shredded within 14 days.
export function generateDuplicateIntakePage(overrides: Partial<IntakePageRow> & { readonly intakeID: string; readonly requestID: string }, rng: Rng): IntakePageRow {
  return generateIntakePage({ duplicate: true, shredDue: daysAfterSeed(14), ...overrides }, rng);
}

// A page whose paper a custodian filed or shredded.
export function generateDisposedIntakePage(overrides: Partial<IntakePageRow> & { readonly intakeID: string; readonly requestID: string }, rng: Rng): IntakePageRow {
  return generateIntakePage({ disposedAt: daysAfterSeed(0), ...overrides }, rng);
}
