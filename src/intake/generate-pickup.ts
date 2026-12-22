import type { pickupsTable } from '@/intake/intake-schema';
import type { Rng } from '@/seed/create-rng';
import { generateTypedID } from '@/seed/generate-random-text';
import { daysAfterSeed } from '@/seed/seed-instant';

export type PickupRow = typeof pickupsTable.$inferInsert & { readonly id: string };

const BOXES = ['PO Box 1', 'PO Box 17', 'PO Box 204', 'PO Box 9001'];

// A pickup logged by a receiver: the box and how many envelopes came back,
// none on a quiet day.
export function generatePickup(overrides: Partial<PickupRow> & { readonly staffID: string }, rng: Rng): PickupRow {
  const pickedUpAt = daysAfterSeed(-rng.integer(0, 20));
  return {
    id: generateTypedID(rng, 'pku'),
    box: rng.pick(BOXES),
    pickedUpAt,
    envelopeCount: rng.chance(0.1) ? 0 : rng.integer(1, 40),
    createdAt: pickedUpAt,
    ...overrides,
  };
}
