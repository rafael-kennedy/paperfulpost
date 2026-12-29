import type { originalsTable } from '@/originals/originals-schema';
import type { Rng } from '@/seed/create-rng';
import { generateOpaqueText, generateTypedID } from '@/seed/generate-random-text';
import { daysAfterSeed } from '@/seed/seed-instant';
import { DAY } from '@/clock/clock-contract';

export type OriginalRow = typeof originalsTable.$inferInsert;

type Owner = { readonly requestID: string; readonly accountID: string; readonly filedBy: string };

function generateSleeve(rng: Rng): string {
  return `${rng.pick(['A', 'B', 'C', 'D'])}-${String(rng.integer(1, 9999)).padStart(4, '0')}`;
}

function generateTrackingNumber(rng: Rng): string {
  return `9405${Array.from({ length: 18 }, () => String(rng.integer(0, 9))).join('')}`;
}

// Paper filed in a sleeve: a hold until some day ahead, or (no hold_until)
// kept for shredding.
export function generateOriginal(overrides: Partial<OriginalRow> & Owner, rng: Rng): OriginalRow {
  const filedAt = daysAfterSeed(-rng.integer(0, 60));
  return {
    mode: 'test',
    status: 'held',
    sleeve: generateSleeve(rng),
    holdUntil: rng.chance(0.7) ? new Date(filedAt.getTime() + rng.integer(30, 2555) * DAY) : null,
    filedAt,
    updatedAt: filedAt,
    ...overrides,
  };
}

// Shredded, its witness another staff member.
export function generateDestroyedOriginal(overrides: Partial<OriginalRow> & Owner & { readonly witnessID: string }, rng: Rng): OriginalRow {
  return generateOriginal({ status: 'destroyed', destroyedAt: daysAfterSeed(0), destroyedBy: overrides.filedBy, ...overrides }, rng);
}

// A held original with a release the account asked for and its user
// confirmed, waiting for a custodian to mail it.
export function generateOriginalWithRelease(overrides: Partial<OriginalRow> & Owner, rng: Rng): OriginalRow {
  return generateOriginal({
    releaseID: generateTypedID(rng, 'rel'), releaseStatus: 'confirmed', releaseAddressSealed: `v1.${generateOpaqueText(rng, 140)}`,
    releaseRequestedAt: daysAfterSeed(-1), releaseConfirmedAt: daysAfterSeed(0), ...overrides,
  }, rng);
}

// Mailed by tracked mail; the address stays until its deletion is due.
export function generateReleasedOriginal(overrides: Partial<OriginalRow> & Owner, rng: Rng): OriginalRow {
  const releasedAt = daysAfterSeed(0);
  return generateOriginalWithRelease({
    status: 'released', releaseStatus: 'mailed', releasedAt, releasedBy: overrides.filedBy, trackingNumber: generateTrackingNumber(rng),
    releaseAddressDeleteDue: new Date(releasedAt.getTime() + 90 * DAY), ...overrides,
  }, rng);
}
