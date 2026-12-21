import type { priceListTable } from '@/billing/billing-schema';
import type { Rng } from '@/seed/create-rng';
import { daysAfterSeed } from '@/seed/seed-instant';

export type PriceLineRow = typeof priceListTable.$inferInsert;

// The pricing thread's numbers ($0.50 a page, $2.00 minimum, $1.00
// unbranded) and the 5 cent creation fee, carved out of the pages
// line. TEST VALUES until Rafael sets the price list.
// PENDING RAFAEL'S PRICE DECISION: attestation, hold (per year begun),
// outbound_letter, outbound_page (per page of the caller's document) and
// return_envelope are the proposed defaults, not approved prices, and are
// placeholders for seeds and tests only. No release price is proposed, so
// release is not listed and is not charged. Production rows come by
// migration once he decides.
export const TEST_PRICE_LINES: readonly { readonly line: string; readonly cents: number }[] = [
  { line: 'pages', cents: 50 },
  { line: 'minimum', cents: 200 },
  { line: 'unbranded', cents: 100 },
  { line: 'creation_fee', cents: 5 },
  { line: 'attestation', cents: 300 },
  { line: 'hold', cents: 500 },
  { line: 'outbound_letter', cents: 250 },
  { line: 'outbound_page', cents: 20 },
  { line: 'return_envelope', cents: 50 },
];

// A test price list line's cents, for generators that mirror priceRequest.
export function readTestPrice(line: string): number {
  return TEST_PRICE_LINES.find((row) => row.line === line)?.cents ?? 0;
}

export function generatePriceLine(overrides: Partial<PriceLineRow>, rng: Rng): PriceLineRow {
  const line = rng.pick(TEST_PRICE_LINES);
  return { id: rng.uuid(), line: line.line, cents: line.cents, effectiveFrom: daysAfterSeed(-rng.integer(30, 400)), ...overrides };
}
