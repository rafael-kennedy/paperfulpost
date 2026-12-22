import type { postalEventsTable } from '@/postal/postal-schema';
import type { Rng } from '@/seed/create-rng';
import { daysAfterSeed } from '@/seed/seed-instant';

export type PostalEventRow = typeof postalEventsTable.$inferInsert;

export function generatePostalEvent(
  overrides: Partial<PostalEventRow> & { readonly requestID: string; readonly accountID: string },
  rng: Rng,
): PostalEventRow {
  return {
    mode: 'live',
    occurredAt: daysAfterSeed(-rng.integer(0, 20)),
    facilityZIP: rng.chance(0.9) ? String(rng.integer(10_000, 99_999)) : null,
    operation: String(rng.integer(100, 999)),
    kind: rng.pick(['physical', 'logical']),
    ...overrides,
  };
}
