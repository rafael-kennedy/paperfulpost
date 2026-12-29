// Breakage alarms for the pricing page: its worked examples are
// what billing charges, and a dated future price shows as upcoming.
import { describe, expect, it } from 'vitest';
import { LIST_PRICES, selectPricesInEffect, selectUpcomingPrices, type ListPrice } from '@/billing/billing-shared';
import { priceRequest } from '@/billing/billing-contract';
import { listSitePages } from '@/site/list-site-pages';

function pricingSections() {
  const pricing = listSitePages('2026-12-17', { effectiveDate: null, mailingAddress: null }).find((page) => page.path === '/pricing/');
  return pricing?.sections ?? [];
}

const NO_ADD_ONS = { mode: 'live', attestation: false, holdDays: null, mail: 'none' } as const;

describe('pricing page', () => {
  it('shows worked examples equal to what billing charges, with the minimum applied', () => {
    const examples = pricingSections().find((section) => section.kind === 'examples');
    if (examples?.kind !== 'examples') throw new TypeError('no examples section');
    const list = selectPricesInEffect(LIST_PRICES, '2026-12-17');
    for (const row of examples.rows) {
      const charged = priceRequest(list, { ...NO_ADD_ONS, pageCount: row.pages, branding: row.unbranded ? 'unbranded' : 'standard' }).total;
      expect(row.total).toBe(`$${(charged / 100).toFixed(2)}`);
    }
    expect(priceRequest(list, { ...NO_ADD_ONS, pageCount: 2, branding: 'standard' }).total).toBe(200);
    expect(priceRequest(list, { ...NO_ADD_ONS, pageCount: 6, branding: 'standard' }).total).toBe(300);
  });

  it('keeps the current price until a later row takes effect, and lists the later one as upcoming', () => {
    const prices: readonly ListPrice[] = [...LIST_PRICES, { line: 'pages', cents: 60, effectiveFrom: '2027-02-01' }];
    expect(selectPricesInEffect(prices, '2027-01-31').get('pages')).toBe(50);
    expect(selectPricesInEffect(prices, '2027-02-01').get('pages')).toBe(60);
    expect(selectUpcomingPrices(prices, '2027-01-31')).toEqual([{ line: 'pages', cents: 60, effectiveFrom: '2027-02-01' }]);
  });
});
