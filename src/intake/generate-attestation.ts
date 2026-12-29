import type { attestationsTable } from '@/intake/intake-schema';
import { ATTESTATION_OUTCOMES } from '@/requests/requests-shared';
import type { Rng } from '@/seed/create-rng';
import { daysAfterSeed } from '@/seed/seed-instant';

export type AttestationRow = typeof attestationsTable.$inferInsert;

// The finding on one request's ink.
export function generateAttestation(
  overrides: Partial<AttestationRow> & { readonly requestID: string; readonly accountID: string; readonly intakeID: string; readonly staffID: string },
  rng: Rng,
): AttestationRow {
  return {
    id: rng.uuid(),
    mode: 'test',
    outcome: rng.pick(ATTESTATION_OUTCOMES),
    attestedAt: daysAfterSeed(-rng.integer(0, 30)),
    ...overrides,
  };
}
