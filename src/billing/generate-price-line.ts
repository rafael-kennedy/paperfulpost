import type { priceListTable } from '@/billing/billing-schema';
import type { Rng } from '@/seed/create-rng';
import { daysAfterSeed } from '@/seed/seed-instant';

export type PriceLineRow = typeof priceListTable.$inferInsert;

// The production price list, the December 15 list Rafael chose on
// 2026-12-29, exactly as migration drizzle/0025_dec15_prices.sql loads
// it, so every test exercises the shipped prices. The 5 cent creation fee
// is carved out of the pages line. release_postage is the USPS Priority
// Mail Flat Rate Envelope Commercial price (Notice 123, 2026-10-04 to
// 2027-01-17).
export const TEST_PRICE_LINES: readonly { readonly line: string; readonly cents: number }[] = [
  { line: 'pages', cents: 50 },
  { line: 'minimum', cents: 200 },
  { line: 'unbranded', cents: 100 },
  { line: 'creation_fee', cents: 5 },
  { line: 'attestation', cents: 500 },
  { line: 'hold', cents: 200 },
  { line: 'hold_further_year', cents: 150 },
  { line: 'outbound_letter', cents: 300 },
  { line: 'outbound_page', cents: 20 },
  { line: 'release', cents: 800 },
  { line: 'release_postage', cents: 1197 },
];

// A test price list line's cents, for generators that mirror priceRequest.
export function readTestPrice(line: string): number {
  return TEST_PRICE_LINES.find((row) => row.line === line)?.cents ?? 0;
}

export function generatePriceLine(overrides: Partial<PriceLineRow>, rng: Rng): PriceLineRow {
  const line = rng.pick(TEST_PRICE_LINES);
  return { id: rng.uuid(), line: line.line, cents: line.cents, effectiveFrom: daysAfterSeed(-rng.integer(30, 400)), ...overrides };
}
