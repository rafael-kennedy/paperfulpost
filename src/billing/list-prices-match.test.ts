import { describe, expect, it } from 'vitest';

import { LIST_PRICES, selectPricesInEffect } from '@/billing/billing-shared';
import { TEST_PRICE_LINES } from '@/billing/generate-price-line';

// The site's list (LIST_PRICES) and the billed rows (TEST_PRICE_LINES, the
// same rows migration 0025 loads) name lines differently; their prices
// must agree, or the site advertises one price and billing charges another.
const SITE_TO_BILLING: Readonly<Record<string, string>> = {
  pages: 'pages', minimum: 'minimum', creation_fee: 'creation_fee', unbranded: 'unbranded', attestation: 'attestation',
  outbound_mail: 'outbound_letter', hold_first_year: 'hold', hold_further_year: 'hold_further_year', release: 'release',
};

describe('the site price list', () => {
  it('shows the prices billing charges', () => {
    const site = selectPricesInEffect(LIST_PRICES, '2099-01-01');
    const billed = new Map(TEST_PRICE_LINES.map((row) => [row.line, row.cents]));
    for (const [line, cents] of site) expect([line, billed.get(SITE_TO_BILLING[line] ?? '')]).toEqual([line, cents]);
  });
});
