import type { priceListTable } from '@/billing/billing-schema';
import { LIST_PRICES } from '@/billing/billing-shared';
import type { Rng } from '@/seed/create-rng';
import { daysAfterSeed } from '@/seed/seed-instant';

export type PriceLineRow = typeof priceListTable.$inferInsert;

// The lines billing charges today (pages, minimum, unbranded), at their
// list prices. The other lines wait on plan C.
const CHARGED_LINES: ReadonlySet<string> = new Set(['pages', 'minimum', 'unbranded']);
export const TEST_PRICE_LINES: readonly { readonly line: string; readonly cents: number }[] = LIST_PRICES
  .filter((row) => CHARGED_LINES.has(row.line))
  .map((row) => ({ line: row.line, cents: row.cents }));

export function generatePriceLine(overrides: Partial<PriceLineRow>, rng: Rng): PriceLineRow {
  const line = rng.pick(TEST_PRICE_LINES);
  return { id: rng.uuid(), line: line.line, cents: line.cents, effectiveFrom: daysAfterSeed(-rng.integer(30, 400)), ...overrides };
}
