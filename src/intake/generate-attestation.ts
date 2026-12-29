import type { attestationsTable } from '@/intake/intake-schema';
import { ATTESTATION_OUTCOMES } from '@/requests/requests-shared';
import type { Rng } from '@/seed/create-rng';
import { daysAfterSeed } from '@/seed/seed-instant';

export type AttestationRow = typeof attestationsTable.$inferInsert;

// An attester's look at one request's paper: the checklist ticked as the
// outcome implies (a printed signature shows toner, no impression and even
// pressure), the original always examined.
export function generateAttestation(
  overrides: Partial<AttestationRow> & { readonly requestID: string; readonly accountID: string; readonly intakeID: string; readonly staffID: string },
  rng: Rng,
): AttestationRow {
  const outcome = overrides.outcome ?? rng.pick(ATTESTATION_OUTCOMES);
  const inked = outcome !== 'printed';
  return {
    id: rng.uuid(),
    mode: 'test',
    checklist: {
      pen_impression: inked && rng.chance(0.9), surface_ink: inked, varying_pressure: inked && rng.chance(0.8), no_toner_sheen: inked,
      examined_original: true,
    },
    outcome,
    attestedAt: daysAfterSeed(-rng.integer(0, 30)),
    ...overrides,
  };
}
