import type { intakePagesTable, intakesTable } from '@/intake/intake-schema';
import type { Rng } from '@/seed/create-rng';
import { generateHex, generateOpaqueText, generateTypedID } from '@/seed/generate-random-text';
import { daysAfterSeed } from '@/seed/seed-instant';

export type IntakeRow = typeof intakesTable.$inferInsert & { readonly id: string };
export type IntakePageRow = typeof intakePagesTable.$inferInsert;

const SOURCE_KINDS = ['pdf', 'jpeg', 'png'] as const;

// An open intake: one scanned PDF, or a few photos, sealed under its own
// key and not matched yet.
export function generateIntake(overrides: Partial<IntakeRow>, rng: Rng): IntakeRow {
  const id = generateTypedID(rng, 'itk');
  const kind = rng.pick(SOURCE_KINDS);
  const files = kind === 'pdf' ? 1 : rng.integer(1, 6);
  const pagesEach = kind === 'pdf' ? rng.integer(1, 12) : 1;
  const sources = Array.from({ length: files }, (_unused, index) => ({ object_key: `intake/${id}/${String(index + 1)}`, kind, pages: pagesEach }));
  return {
    id,
    mode: 'test',
    state: 'open',
    requestID: null,
    dataKeyWrapped: generateOpaqueText(rng, 80),
    keyVersion: 1,
    sources,
    scanPageCount: files * pagesEach,
    createdAt: daysAfterSeed(-rng.integer(0, 2)),
    closedAt: null,
    ...overrides,
  };
}

// A closed intake: its key is gone, so its stored scan is unreadable.
export function generateClosedIntake(overrides: Partial<IntakeRow> & { readonly requestID: string }, rng: Rng): IntakeRow {
  return generateIntake({ state: rng.pick(['completed', 'missing_page', 'discarded'] as const), dataKeyWrapped: null, closedAt: daysAfterSeed(0), ...overrides }, rng);
}

// A matched page, from its QR code (with the crop's hash) or a typed hint.
export function generateIntakePage(overrides: Partial<IntakePageRow> & { readonly intakeID: string; readonly requestID: string }, rng: Rng): IntakePageRow {
  const byCode = rng.chance(0.85);
  return {
    scanPage: rng.integer(1, 12),
    page: rng.integer(1, 12),
    matchMethod: byCode ? 'qr' : 'manual_code',
    cropSHA256: byCode ? generateHex(rng, 64) : null,
    createdAt: daysAfterSeed(0),
    ...overrides,
  };
}
