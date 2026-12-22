// Charging at create through the ledger. Breaks when a create charges
// without a ledger entry or charges a line the quote did not list, when a
// settle or refund of a line stops writing its entry (from any path), when
// a live create the balance cannot cover gets through or leaves a row,
// when a live letter is priced with no outbound price, when GET
// /v1/balance stops reading the cached balance, when balance.low fires on
// every charge below the threshold, and when the ledger download loses
// entries or lets a spreadsheet run a cell.
import { describe, expect, it } from 'vitest';
import { seedAccount, seedAPIKey, seedPriceList } from '@/seed/scenarios/scenario-builders';
import { seedLiveReadiness } from '@/seed/scenarios/seed-live-readiness';
import { useTestApp } from '@/test-utils/setup-app';
import { startScenario } from '@/test-utils/scenario';
import { createTestClient, type TestClient } from '@/test-utils/test-client';
import { seedSignedInAccount } from '@/test-utils/dashboard-client';
import { makePlainPDF, pdfBlob } from '@/test-utils/make-documents';
import { TEST_ORIGINS } from '@/test-utils/setup-app';
import { createRequestThroughAPI } from '@/test-utils/webhook-fixtures';

const app = useTestApp();

const ADDRESS = { line1: '1 Synthetic Way', city: 'Testville', state: 'KY', postal_code: '40403' } as const;

const MAILED_WITH_EXTRAS = {
  delivery: 'mail_with_return_envelope', attestation: 'true', 'original[disposition]': 'hold', 'original[hold_days]': '400',
  'signer[address][line1]': '1 Synthetic Way', 'signer[address][city]': 'Testville', 'signer[address][state]': 'KY', 'signer[address][postal_code]': '40403',
} as const;

type LedgerRow = { kind: string; cents: number; reason: string | null };

async function readLedger(requestID: string): Promise<LedgerRow[]> {
  return app.sql<LedgerRow>('select kind, cents, reason from ledger_entries where request_id = $1 order by kind, reason', [requestID]);
}

async function arrangeLive(seed: number, topUpCents: number): Promise<{ client: TestClient; accountID: string }> {
  await app.sql('update platform_settings set live_mode_enabled = true where id = 1');
  const context = startScenario(app, seed);
  await seedPriceList(context);
  const account = await seedAccount(context);
  const liveKey = await seedAPIKey(context, account, 'live');
  await seedLiveReadiness(context, account, { topUpCents });
  return { client: createTestClient(app, liveKey.raw), accountID: account.accountID };
}

describe('charging a create', () => {
  it('charges every priced line in one ledger entry, settles the letter once mailed and refunds the rest on cancel', async () => {
    const context = startScenario(app, 5101);
    await seedPriceList(context);
    const client = createTestClient(app, (await seedAccount(context)).testKey.raw);
    const quoted = await client.post('/v1/quotes', { json: { page_count: 2, signer: { name: 'Test Signer', address: ADDRESS }, delivery: 'mail_with_return_envelope',
      attestation: true, original: { disposition: 'hold', hold_days: 400 } } });
    const id = await createRequestThroughAPI(client, { fields: MAILED_WITH_EXTRAS });
    await app.tasks.drain();
    type Priced = { total: number; lines: { code: string; quantity: number; amount: number; state: string }[] };
    const quote = quoted.body['price'] as Priced;
    const price = (await client.get(`/v1/signature_requests/${id}`)).body['price'] as Priced;
    // Quote and create agree; 2 pages, attestation, two hold years, the
    // letter, whose lines settled when its task mailed it through the fake
    // provider.
    expect([price.total, price.lines.map((line) => line.code)]).toEqual([quote.total, quote.lines.map((line) => line.code)]);
    expect(price.lines.map((line) => [line.code, line.quantity, line.amount, line.state])).toEqual([
      ['attestation', 1, 300, 'refundable'], ['creation_fee', 1, 5, 'refundable'], ['hold', 2, 1000, 'refundable'],
      ['outbound_letter', 1, 250, 'settled'], ['outbound_page', 2, 40, 'settled'], ['pages', 2, 195, 'refundable'], ['return_envelope', 1, 50, 'settled'],
    ]);
    expect(quote.total).toBe(1840);

    expect((await client.post(`/v1/signature_requests/${id}/cancel`)).status).toBe(200);
    expect(await readLedger(id)).toEqual([
      { kind: 'charge', cents: -1840, reason: null },
      { kind: 'refund', cents: 300, reason: 'attestation' }, { kind: 'refund', cents: 1000, reason: 'hold' }, { kind: 'refund', cents: 195, reason: 'pages' },
      { kind: 'settle', cents: 5, reason: 'creation_fee' }, { kind: 'settle', cents: 250, reason: 'outbound_letter' },
      { kind: 'settle', cents: 40, reason: 'outbound_page' }, { kind: 'settle', cents: 50, reason: 'return_envelope' },
    ]);
    // Test mode is free: available goes negative by what was kept.
    const balance = await client.get('/v1/balance');
    expect([balance.body['available'], balance.body['refundable'], balance.body['settled']]).toEqual([-345, 0, { current_month: 345, all_time: 345 }]);
  });

  it('refuses a live create the balance cannot cover before writing anything, and takes one that fits from available', async () => {
    const { client, accountID } = await arrangeLive(5102, 250);
    await createRequestThroughAPI(client);
    expect((await client.get('/v1/balance')).body).toMatchObject({ livemode: true, available: 50, refundable: 200 });

    const short = await client.post('/v1/signature_requests', { form: plainForm() });
    expect([short.status, (short.body['error'] as { code: string }).code]).toEqual([402, 'insufficient_balance']);
    expect(await app.sql('select count(*)::int as n from requests where account_id = $1', [accountID])).toEqual([{ n: 1 }]);
  });

  it('refuses a live letter while no outbound_letter price is in effect', async () => {
    const { client } = await arrangeLive(5103, 10_000);
    await app.sql(`delete from price_list where line = 'outbound_letter'`);
    const quoted = await client.post('/v1/quotes', { json: { page_count: 2, signer: { name: 'Test Signer', address: ADDRESS }, delivery: 'mail' } });
    expect([quoted.status, (quoted.body['error'] as { code: string }).code]).toEqual([500, 'service_misconfigured']);
  });

  it('records balance.low once when available crosses below the threshold, not on each later charge', async () => {
    const context = startScenario(app, 5104);
    await seedPriceList(context);
    const account = await seedAccount(context);
    const client = createTestClient(app, account.testKey.raw);
    await app.sql(`update accounts set low_balance_cents = 300 where id = $1`, [account.accountID]);
    await app.sql(`select ledger_append($1, 'test', 'top_up', 700, null, null, 'cs_test_low_balance', null)`, [account.accountID]);
    for (let created = 0; created < 4; created += 1) await createRequestThroughAPI(client);
    // 700, 500, 300, 100 (crossed), -100.
    expect(await app.sql(`select type, object_id from events where type = 'balance.low'`)).toEqual([{ type: 'balance.low', object_id: account.accountID }]);
  });
});

function plainForm(): FormData {
  const form = new FormData();
  form.set('file', pdfBlob(makePlainPDF(2)));
  form.set('signer[name]', 'Test Signer');
  return form;
}

describe('the ledger download', () => {
  it('lists every entry of the mode oldest first with available after each, and neutralizes a formula in a note', async () => {
    const signedIn = await seedSignedInAccount(app, startScenario(app, 5105));
    const accountID = signedIn.account.accountID;
    await app.sql(`select ledger_append($1, 'test', 'top_up', 2500, null, null, 'cs_test_download', null)`, [accountID]);
    await app.sql(`select ledger_append($1, 'test', 'adjustment', -500, null, null, null, '=HYPERLINK("x")')`, [accountID]);
    await app.sql(`select ledger_append($1, 'live', 'adjustment', 900, null, null, null, 'other_mode')`, [accountID]);

    const response = await app.api.request(`${TEST_ORIGINS.app}/dashboard/api/test/ledger.csv`, {
      headers: { cookie: `__Host-pfp_session=${signedIn.token}`, 'cf-connecting-ip': '198.51.100.20' },
    });
    expect(response.headers.get('content-type')).toBe('text/csv; charset=utf-8');
    const rows = (await response.text()).trimEnd().split('\r\n').map((line) => line.split(',').slice(2));
    expect(rows).toEqual([
      ['kind', 'amount_cents', 'available_after_cents', 'signature_request', 'top_up', 'note'],
      ['top_up', '2500', '2500', '', '', ''],
      ['adjustment', '-500', '2000', '', '', `"'=HYPERLINK(""x"")"`],
    ]);
  });
});
