import type { priceListTable } from '@/billing/billing-schema';
import type { Rng } from '@/seed/create-rng';
import { daysAfterSeed } from '@/seed/seed-instant';

export type PriceLineRow = typeof priceListTable.$inferInsert;

// The pricing thread's numbers ($0.50 a page, $2.00 minimum, $1.00
// unbranded), TEST VALUES until decision 12 sets the list.
export const TEST_PRICE_LINES: readonly { readonly line: string; readonly cents: number }[] = [
  { line: 'pages', cents: 50 },
  { line: 'minimum', cents: 200 },
  { line: 'unbranded', cents: 100 },
];

export function generatePriceLine(overrides: Partial<PriceLineRow>, rng: Rng): PriceLineRow {
  const line = rng.pick(TEST_PRICE_LINES);
  return { id: rng.uuid(), line: line.line, cents: line.cents, effectiveFrom: daysAfterSeed(-rng.integer(30, 400)), ...overrides };
}
