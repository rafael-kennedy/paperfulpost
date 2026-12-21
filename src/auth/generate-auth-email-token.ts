import type { authEmailTokensTable } from '@/auth/auth-schema';
import { HOUR } from '@/clock/clock-contract';
import type { Rng } from '@/seed/create-rng';
import { generateOpaqueText } from '@/seed/generate-random-text';
import { daysAfterSeed } from '@/seed/seed-instant';

export type AuthEmailTokenRow = typeof authEmailTokensTable.$inferInsert;

// An unused reset link, valid one hour, or an email change carrying the
// new address sealed (opaque here).
export function generateAuthEmailToken(overrides: Partial<AuthEmailTokenRow> & { readonly userID: string }, rng: Rng): AuthEmailTokenRow {
  const purpose = overrides.purpose ?? rng.pick(['reset', 'change_email'] as const);
  const createdAt = daysAfterSeed(-rng.integer(0, 3));
  return {
    id: rng.uuid(),
    purpose,
    tokenHMAC: generateOpaqueText(rng),
    pendingEmailSealed: purpose === 'change_email' ? `v1.${generateOpaqueText(rng, 70)}` : null,
    createdAt,
    expiresAt: new Date(createdAt.getTime() + HOUR),
    usedAt: rng.chance(0.2) ? new Date(createdAt.getTime() + 10 * 60 * 1000) : null,
    ...overrides,
  };
}
