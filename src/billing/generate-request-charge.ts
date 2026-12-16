import type { requestChargesTable } from '@/billing/billing-schema';
import type { Rng } from '@/seed/create-rng';
import { daysAfterSeed } from '@/seed/seed-instant';

export type RequestChargeRow = typeof requestChargesTable.$inferInsert;

// The per-page base line, in any of its three states.
export function generateRequestCharge(
  overrides: Partial<RequestChargeRow> & { readonly requestID: string; readonly accountID: string },
  rng: Rng,
): RequestChargeRow {
  const quantity = rng.integer(1, 30);
  const state = rng.pick(['refundable', 'refundable', 'settled', 'refunded'] as const);
  return {
    id: rng.uuid(),
    mode: 'test',
    line: 'pages',
    quantity,
    unitCents: 50,
    cents: Math.max(200, quantity * 50),
    state,
    settlesOn: 'first_return_received',
    settledAt: state === 'settled' ? daysAfterSeed(0) : null,
    refundedAt: state === 'refunded' ? daysAfterSeed(0) : null,
    createdAt: daysAfterSeed(-rng.integer(1, 20)),
    ...overrides,
  };
}
