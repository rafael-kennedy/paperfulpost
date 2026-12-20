import type { idempotencyKeysTable } from '@/idempotency/idempotency-schema';
import type { Rng } from '@/seed/create-rng';
import { generateHex, generateOpaqueText, generateTypedID } from '@/seed/generate-random-text';
import { daysAfterSeed } from '@/seed/seed-instant';
import { DAY } from '@/clock/clock-contract';

export type IdempotencyKeyRow = typeof idempotencyKeysTable.$inferInsert;

// The SDKs send a UUID; curl users send anything up to 255 characters.
export function generateIdempotencyKey(overrides: Partial<IdempotencyKeyRow> & { readonly accountID: string }, rng: Rng): IdempotencyKeyRow {
  const createdAt = daysAfterSeed(-rng.integer(0, 23) / 24);
  return {
    id: rng.uuid(),
    mode: 'test',
    key: rng.chance(0.8) ? rng.uuid() : `ref-${String(rng.integer(1, 999_999))}-retry`,
    requestSHA256: generateHex(rng, 64),
    route: 'POST /v1/signature_requests',
    responseStatus: 201,
    requestID: null,
    responseSealed: `v1.${generateOpaqueText(rng, 600)}`,
    createdAt,
    expiresAt: new Date(createdAt.getTime() + DAY),
    ...overrides,
  };
}

// A claim whose work committed (bound to its object, V4-1) but whose
// response was never saved: the isolate died, or the save failed.
export function generateBoundIdempotencyClaim(overrides: Partial<IdempotencyKeyRow> & { readonly accountID: string }, rng: Rng): IdempotencyKeyRow {
  return generateIdempotencyKey({ responseStatus: null, responseSealed: null, requestID: generateTypedID(rng, 'sr'), ...overrides }, rng);
}
