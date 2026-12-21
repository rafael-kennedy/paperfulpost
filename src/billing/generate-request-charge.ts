import type { requestChargesTable } from '@/billing/billing-schema';
import { readTestPrice } from '@/billing/generate-price-line';
import type { Rng } from '@/seed/create-rng';
import { daysAfterSeed } from '@/seed/seed-instant';

export type RequestChargeRow = typeof requestChargesTable.$inferInsert;

// The amounts priceRequest would charge for one line, from the test price
// list (TEST_PRICE_LINES). This generator never reads the price_list
// table: a creation_fee line is one fee (5 cents, settles_on caller_end,
// plan 0004), and a pages line, for the quantity asked for or a random
// one, has that fee carved out of it.
function pickLineAmounts(line: string, rng: Rng, pageCount: number | undefined) {
  const fee = readTestPrice('creation_fee');
  if (line === 'creation_fee') return { quantity: 1, unitCents: fee, cents: fee, settlesOn: 'caller_end' };
  const quantity = pageCount ?? rng.integer(1, 30);
  const perPage = readTestPrice('pages');
  return { quantity, unitCents: perPage, cents: Math.max(readTestPrice('minimum'), quantity * perPage) - fee, settlesOn: 'first_return_received' };
}

// A pages line (or the line asked for), in any of its three states.
export function generateRequestCharge(
  overrides: Partial<RequestChargeRow> & { readonly requestID: string; readonly accountID: string },
  rng: Rng,
): RequestChargeRow {
  const line = overrides.line ?? 'pages';
  const amounts = pickLineAmounts(line, rng, overrides.quantity);
  const state = rng.pick(['refundable', 'refundable', 'settled', 'refunded'] as const);
  return {
    id: rng.uuid(),
    mode: 'test',
    line,
    ...amounts,
    state,
    settledAt: state === 'settled' ? daysAfterSeed(0) : null,
    refundedAt: state === 'refunded' ? daysAfterSeed(0) : null,
    createdAt: daysAfterSeed(-rng.integer(1, 20)),
    ...overrides,
  };
}
