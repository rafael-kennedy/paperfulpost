// The creation fee is carved out of the pages line, settles on
// an end the caller caused or accepted, and comes back when we end the
// request; every other line not done is refunded on cancel and expiry.
// The letter includes 3 pages and the return envelope, the hold is priced
// by the year begun, and the migrated list is the one tests use.
import { describe, expect, inject, it } from 'vitest';
import { priceHoldExtension, priceRelease, priceRequest } from '@/billing/billing-contract';
import { TEST_PRICE_LINES } from '@/billing/generate-price-line';
import { seedAccount, seedPriceList } from '@/seed/scenarios/scenario-builders';
import { startScenario } from '@/test-utils/scenario';
import { useTestApp } from '@/test-utils/setup-app';
import { createTestClient, type TestClient } from '@/test-utils/test-client';
import { openSnapshot } from '@/test-utils/test-database';
import { createRequestThroughAPI } from '@/test-utils/webhook-fixtures';

const app = useTestApp();

async function arrange(seed: number): Promise<TestClient> {
  const context = startScenario(app, seed);
  await seedPriceList(context);
  const account = await seedAccount(context);
  return createTestClient(app, account.testKey.raw);
}

const advancePath = (id: string): string => `/v1/test_helpers/signature_requests/${id}/advance`;
const states = async (id: string) => app.sql('select line, state from request_charges where request_id = $1 order by line', [id]);

async function quoteLines(client: TestClient, pageCount: number): Promise<unknown> {
  const quoted = await client.post('/v1/quotes', { json: { page_count: pageCount, signer: { name: 'Test Signer' } } });
  expect(quoted.status, JSON.stringify(quoted.body)).toBe(200);
  return quoted.body['price'];
}

describe('pricing with a creation fee', () => {
  it('carves 5 cents out of pages without changing the total, and a quote lists what the create charges', async () => {
    const client = await arrange(4001);
    const fee = { code: 'creation_fee', quantity: 1, unit_amount: 5, amount: 5, state: 'refundable', settles_on: 'caller_end' };
    expect(await quoteLines(client, 10)).toEqual({
      currency: 'usd', total: 500,
      lines: [fee, { code: 'pages', quantity: 10, unit_amount: 50, amount: 495, state: 'refundable', settles_on: 'first_return_received' }],
    });
    const quoted = await quoteLines(client, 2);
    expect(quoted).toMatchObject({ total: 200, lines: [fee, { code: 'pages', amount: 195 }] });
    const created = await client.get(`/v1/signature_requests/${await createRequestThroughAPI(client)}`);
    expect(created.body['price']).toEqual(quoted);
  });

  it('charges no fee line when the list has none, and never more fee than the pages amount', () => {
    const list = new Map([['pages', 50], ['minimum', 200]]);
    const options = { mode: 'test', pageCount: 3, branding: 'standard', attestation: false, holdDays: null, mail: false } as const;
    expect(priceRequest(list, options).lines.map((line) => [line.code, line.amount])).toEqual([['pages', 200]]);
    const capped = priceRequest(new Map([...list, ['creation_fee', 900]]), options);
    expect([capped.total, capped.lines.map((line) => [line.code, line.amount])]).toEqual([200, [['creation_fee', 200], ['pages', 0]]]);
  });
});

describe('charges at the end of a request', () => {
  it('keeps only the fee on a caller cancel, and the balance shows it settled with nothing left refundable', async () => {
    const client = await arrange(4002);
    const id = await createRequestThroughAPI(client, { fields: { branding: 'unbranded' } });
    expect((await client.post(`/v1/signature_requests/${id}/cancel`)).status).toBe(200);
    expect(await states(id)).toEqual([
      { line: 'creation_fee', state: 'settled' }, { line: 'pages', state: 'refunded' }, { line: 'unbranded', state: 'refunded' },
    ]);
    const balance = await client.get('/v1/balance');
    expect([balance.body['refundable'], balance.body['settled']]).toEqual([0, { current_month: 5, all_time: 5 }]);
  });

  it('refunds every line, the fee included, when we end the request (lob_failure, by_staff)', async () => {
    const client = await arrange(4003);
    for (const detail of ['lob_failure', 'by_staff']) {
      const id = await createRequestThroughAPI(client, { fields: { branding: 'unbranded' } });
      const canceled = await client.post(advancePath(id), { json: { status: 'canceled', status_detail: detail } });
      expect(canceled.body, detail).toMatchObject({ status: 'canceled', status_detail: detail });
      expect(await states(id), detail).toEqual([
        { line: 'creation_fee', state: 'refunded' }, { line: 'pages', state: 'refunded' }, { line: 'unbranded', state: 'refunded' },
      ]);
    }
  });

  it('settles the fee and refunds the rest on an account close cancel', async () => {
    const client = await arrange(4004);
    const id = await createRequestThroughAPI(client);
    await client.post(advancePath(id), { json: { status: 'canceled', status_detail: 'account_closed' } });
    expect(await states(id)).toEqual([{ line: 'creation_fee', state: 'settled' }, { line: 'pages', state: 'refunded' }]);
  });

  it('leaves no line refundable when a request completes without passing received', async () => {
    const client = await arrange(4005);
    const id = await createRequestThroughAPI(client, { fields: { branding: 'unbranded' } });
    // Entered processing at checking, as isAllowedStep permits.
    await app.sql(`update requests set status = 'processing', status_detail = 'checking' where id = $1`, [id]);
    expect((await client.post(advancePath(id), { json: { status: 'completed' } })).body).toMatchObject({ status: 'completed' });
    expect(await states(id)).toEqual([
      { line: 'creation_fee', state: 'settled' }, { line: 'pages', state: 'settled' }, { line: 'unbranded', state: 'settled' },
    ]);
  });

  it('keeps work done when a request expires after its first return', async () => {
    const client = await arrange(4006);
    const id = await createRequestThroughAPI(client);
    await client.post(advancePath(id), { json: { status: 'requires_action', status_detail: 'missing_page' } });
    // The first return alone settles the fee.
    expect(await states(id)).toEqual([{ line: 'creation_fee', state: 'settled' }, { line: 'pages', state: 'settled' }]);
    expect((await client.post(advancePath(id), { json: { status: 'expired' } })).body).toMatchObject({ status: 'expired' });
    expect(await states(id)).toEqual([{ line: 'creation_fee', state: 'settled' }, { line: 'pages', state: 'settled' }]);
  });
});

describe('the shipped list', () => {
  it('is exactly TEST_PRICE_LINES in a freshly migrated database, at the decision instant', async () => {
    const pg = await openSnapshot(inject('testDatabaseSnapshot'));
    try {
      const rows = (await pg.query<{ line: string; cents: number; effective_from: Date }>('select line, cents, effective_from from price_list order by line')).rows;
      expect(rows.map((row) => ({ line: row.line, cents: row.cents }))).toEqual([...TEST_PRICE_LINES].sort((a, b) => (a.line < b.line ? -1 : 1)));
      expect(new Set(rows.map((row) => row.effective_from.toISOString()))).toEqual(new Set(['2026-12-29T19:30:00.000Z']));
    } finally {
      await pg.close();
    }
  });
});

describe('the letter, the hold by the year and the release', () => {
  it('includes 3 pages and the return envelope in the letter, charging each page after those', async () => {
    const client = await arrange(4007);
    const signer = { name: 'Test Signer', address: { line1: '1 Synthetic Way', city: 'Testville', state: 'KY', postal_code: '40403' } };
    const letterLines = async (pageCount: number, delivery: string) => {
      const quoted = await client.post('/v1/quotes', { json: { page_count: pageCount, signer, delivery } });
      expect(quoted.status, JSON.stringify(quoted.body)).toBe(200);
      const price = quoted.body['price'] as { total: number; lines: { code: string; quantity: number; amount: number }[] };
      return { total: price.total, lines: price.lines.filter((line) => line.code.startsWith('outbound')).map((line) => [line.code, line.quantity, line.amount]) };
    };
    expect(await letterLines(3, 'mail')).toEqual({ total: 500, lines: [['outbound_letter', 1, 300]] });
    expect(await letterLines(5, 'mail')).toEqual({ total: 590, lines: [['outbound_letter', 1, 300], ['outbound_page', 2, 40]] });
    expect(await letterLines(3, 'mail_with_return_envelope')).toEqual(await letterLines(3, 'mail'));
  });

  it('charges the first hold year and each further year begun, extensions at the further-year price', () => {
    const list = new Map(TEST_PRICE_LINES.map((row) => [row.line, row.cents]));
    const hold = (holdDays: number) => priceRequest(list, { mode: 'live', pageCount: 1, branding: 'standard', attestation: false, holdDays, mail: false })
      .lines.filter((line) => line.code.startsWith('hold')).map((line) => [line.code, line.quantity, line.amount]);
    expect(hold(365)).toEqual([['hold', 1, 200]]);
    expect(hold(400)).toEqual([['hold', 1, 200], ['hold_further_year', 1, 150]]);
    expect(hold(2555)).toEqual([['hold', 1, 200], ['hold_further_year', 6, 900]]);
    expect(priceHoldExtension(list, 400).lines).toEqual([
      { code: 'hold_extension', quantity: 2, unitAmount: 150, amount: 300, state: 'refundable', settlesOn: 'hold_filed' },
    ]);
  });

  it('charges the release fee and its postage, both settling when the release is accepted', () => {
    const list = new Map(TEST_PRICE_LINES.map((row) => [row.line, row.cents]));
    expect(priceRelease(list)).toEqual({ currency: 'usd', total: 1997, lines: [
      { code: 'release', quantity: 1, unitAmount: 800, amount: 800, state: 'refundable', settlesOn: 'release_accepted' },
      { code: 'release_postage', quantity: 1, unitAmount: 1197, amount: 1197, state: 'refundable', settlesOn: 'release_accepted' },
    ] });
  });
});
