// The balance as the dashboard reads it (GET /v1/balance, billing-routes.ts).
import { z } from 'zod';

export const balanceViewSchema = z.object({
  available: z.number().int(),
  refundable: z.number().int(),
  settled: z.object({ current_month: z.number().int(), all_time: z.number().int() }),
});
export type BalanceView = z.infer<typeof balanceViewSchema>;

// The list prices the marketing site shows, as Rafael set them on
// 2026-12-15 (docs/plans/0003-marketing-site/prices.md). Each row has the
// shape of a price_list row. A price change is a new row here with a later
// effectiveFrom, 30 days after notice, and a site rebuild on that day.
// Rafael confirmed this list, with the creation fee, on 2026-12-29.

export type PriceLineCode = 'pages' | 'minimum' | 'creation_fee' | 'unbranded' | 'attestation' | 'outbound_mail' | 'hold_first_year' | 'hold_further_year' | 'release';

export type ListPrice = { readonly line: PriceLineCode; readonly cents: number; readonly effectiveFrom: string };

const DECIDED = '2026-12-15';

export const LIST_PRICES: readonly ListPrice[] = [
  { line: 'pages', cents: 50, effectiveFrom: DECIDED },
  { line: 'minimum', cents: 200, effectiveFrom: DECIDED },
  // Carved out of the pages line, not added to it; kept when the caller
  // cancels or the request expires.
  { line: 'creation_fee', cents: 5, effectiveFrom: DECIDED },
  { line: 'unbranded', cents: 100, effectiveFrom: DECIDED },
  { line: 'attestation', cents: 500, effectiveFrom: DECIDED },
  { line: 'outbound_mail', cents: 300, effectiveFrom: DECIDED },
  { line: 'hold_first_year', cents: 200, effectiveFrom: DECIDED },
  { line: 'hold_further_year', cents: 150, effectiveFrom: DECIDED },
  { line: 'release', cents: 800, effectiveFrom: DECIDED },
];

// The rows in effect on a day (ISO date), one per line: the latest
// effectiveFrom on or before it, as readPriceList picks from price_list.
export function selectPricesInEffect(prices: readonly ListPrice[], day: string): ReadonlyMap<PriceLineCode, number> {
  const current = new Map<PriceLineCode, ListPrice>();
  for (const row of prices) {
    const held = current.get(row.line);
    if (row.effectiveFrom <= day && (held === undefined || held.effectiveFrom < row.effectiveFrom)) current.set(row.line, row);
  }
  return new Map([...current].map(([line, row]) => [line, row.cents]));
}

// Rows that take effect after a day, earliest first, for "upcoming" notices.
export function selectUpcomingPrices(prices: readonly ListPrice[], day: string): readonly ListPrice[] {
  return prices.filter((row) => row.effectiveFrom > day).toSorted((a, b) => a.effectiveFrom.localeCompare(b.effectiveFrom));
}
