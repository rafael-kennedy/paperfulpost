import type { accountSessionsTable } from '@/auth/auth-schema';
import { DAY, HOUR } from '@/clock/clock-contract';
import type { Rng } from '@/seed/create-rng';
import { generateOpaqueText, generateTypedID } from '@/seed/generate-random-text';
import { daysAfterSeed } from '@/seed/seed-instant';

export type AccountSessionRow = typeof accountSessionsTable.$inferInsert & { readonly id: string };

// A live session: 7 day absolute and 12 hour idle expiry from its last
// use. token_hmac is opaque; a scenario that signs in stores the HMAC of
// a real token.
export function generateAccountSession(
  overrides: Partial<AccountSessionRow> & { readonly userID: string; readonly accountID: string },
  rng: Rng,
): AccountSessionRow {
  const createdAt = overrides.createdAt ?? daysAfterSeed(-rng.integer(0, 6));
  const lastUse = new Date(createdAt.getTime() + rng.integer(0, 11) * HOUR);
  return {
    id: generateTypedID(rng, 'ses'),
    tokenHMAC: generateOpaqueText(rng),
    createdAt,
    expiresAt: new Date(createdAt.getTime() + 7 * DAY),
    idleExpiresAt: new Date(lastUse.getTime() + 12 * HOUR),
    mfaVerifiedAt: null,
    stepUpAt: rng.chance(0.3) ? lastUse : null,
    secondFactorFailures: rng.chance(0.1) ? rng.integer(1, 4) : 0,
    revokedAt: null,
    ...overrides,
  };
}

export function generateRevokedAccountSession(
  overrides: Partial<AccountSessionRow> & { readonly userID: string; readonly accountID: string },
  rng: Rng,
): AccountSessionRow {
  return generateAccountSession({ revokedAt: daysAfterSeed(0), ...overrides }, rng);
}
