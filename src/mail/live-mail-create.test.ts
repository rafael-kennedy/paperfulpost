// What a live mailed create does before and as it commits, with Lob's
// address verification answered by a mocked fetch. Breaks when a paid
// verification is made for a create that cannot go through, when an
// undeliverable address or a spent budget still creates or charges, when
// a letter the return envelope cannot hold is accepted, when a Lob
// tracking event is kept twice or under the wrong account, or when the
// cover sheet prints anything but MAIL_FROM_ADDRESS (or a live create goes
// through without one).
import { PDFDocument } from 'pdf-lib';
import { describe, expect, it } from 'vitest';
import { recordOutboundEvent } from '@/mail/mail-contract';
import { seedAccount, seedAPIKey, seedPriceList } from '@/seed/scenarios/scenario-builders';
import { seedLiveReadiness } from '@/seed/scenarios/seed-live-readiness';
import { makePlainPDF, pdfBlob } from '@/test-utils/make-documents';
import { startScenario } from '@/test-utils/scenario';
import { readPageContents } from '@/test-utils/read-stamped-pdf';
import { TEST_MAIL_FROM, TEST_ORIGINS, useTestApp } from '@/test-utils/setup-app';
import { createTestClient, type TestClient } from '@/test-utils/test-client';

const app = useTestApp();

const VERIFY_URL = 'https://api.lob.com/v1/us_verifications';
const SIGNATURE_PLACED = { 'signature_fields[0][page]': '1', 'signature_fields[0][x]': '72', 'signature_fields[0][y]': '72', 'signature_fields[0][width]': '180', 'signature_fields[0][height]': '36' };

async function arrangeLive(seed: number, topUpCents = 10_000): Promise<{ client: TestClient; accountID: string; testClient: TestClient }> {
  await app.sql('update platform_settings set live_mode_enabled = true where id = 1');
  const context = startScenario(app, seed);
  await seedPriceList(context);
  const account = await seedAccount(context);
  const liveKey = await seedAPIKey(context, account, 'live');
  await seedLiveReadiness(context, account, { topUpCents });
  return { client: createTestClient(app, liveKey.raw), accountID: account.accountID, testClient: createTestClient(app, account.testKey.raw) };
}

// The verification calls made, each answered with deliverability.
function answerVerification(deliverability: string): () => number {
  app.fetcher.handlers.set(VERIFY_URL, () => Response.json({ deliverability }));
  return () => app.fetcher.requests.filter((request) => request.url === VERIFY_URL).length;
}

type Mailing = { readonly pages?: number; readonly delivery?: string; readonly fields?: Readonly<Record<string, string>> };

async function createMailed(client: TestClient, mailing: Mailing = {}) {
  const form = new FormData();
  form.set('file', pdfBlob(makePlainPDF(mailing.pages ?? 1)));
  const fields = {
    delivery: mailing.delivery ?? 'mail', 'signer[name]': 'Test Signer', 'signer[address][line1]': '1 Synthetic Way',
    'signer[address][city]': 'Testville', 'signer[address][state]': 'KY', 'signer[address][postal_code]': '40403', ...mailing.fields,
  };
  for (const [key, value] of Object.entries(fields)) form.set(key, value);
  const response = await client.post('/v1/signature_requests', { form });
  const error = response.body['error'] as { code: string; param?: string } | undefined;
  return { status: response.status, code: error?.code ?? null, id: String(response.body['id']), pdfURL: String(response.body['pdf_url']) };
}

async function readCounters(accountID: string): Promise<unknown[]> {
  return app.sql(`select counter, used from spend_counters where account_id = $1 order by counter`, [accountID]);
}

async function countRows(accountID: string): Promise<unknown> {
  const [row] = await app.sql(`select (select count(*) from requests where account_id = $1)::int as requests,
    (select count(*) from ledger_entries where account_id = $1 and kind = 'charge')::int as charges`, [accountID]);
  return row;
}

describe('a live mailed create', () => {
  it('verifies the address once and takes one letter and one verification', async () => {
    const calls = answerVerification('deliverable_missing_unit');
    const { client, accountID } = await arrangeLive(7701);
    expect((await createMailed(client)).status).toBe(201);
    expect(calls()).toBe(1);
    expect(await readCounters(accountID)).toEqual([{ counter: 'letter', used: 1 }, { counter: 'verification', used: 1 }]);
  });

  it('makes no paid call when the balance does not cover it', async () => {
    const calls = answerVerification('deliverable');
    const { client } = await arrangeLive(7702, 1);
    expect((await createMailed(client)).code).toBe('insufficient_balance');
    expect(calls()).toBe(0);
  });

  it('refuses an undeliverable address before writing or charging', async () => {
    answerVerification('undeliverable');
    const { client, accountID } = await arrangeLive(7703);
    expect((await createMailed(client)).code).toBe('address_undeliverable');
    expect(await countRows(accountID)).toEqual({ requests: 0, charges: 0 });
  });

  it('refuses with outbound_capacity, charging nothing, once the letters or verifications are used up', async () => {
    const calls = answerVerification('deliverable');
    const { client, accountID } = await arrangeLive(7704);
    await app.sql('update platform_settings set letters_monthly_account = 1, letters_alert_at = 1, verifications_monthly_account = 2 where id = 1');
    expect((await createMailed(client)).status).toBe(201);
    expect(app.operatorAlerts).toContain('ALERT_LETTER_BUDGET');
    expect((await createMailed(client)).code).toBe('outbound_capacity');
    expect(calls()).toBe(2);
    // The verification share is spent too, so the third makes no call.
    expect((await createMailed(client)).code).toBe('outbound_capacity');
    expect(calls()).toBe(2);
    expect(await countRows(accountID)).toEqual({ requests: 1, charges: 1 });
    expect(await readCounters(accountID)).toEqual([{ counter: 'letter', used: 1 }, { counter: 'verification', used: 2 }]);
  });
});

describe('the return envelope page limit', () => {
  it('takes 4 sheets after the cover sheet and no more, counting an appended signature page', async () => {
    const context = startScenario(app, 7705);
    await seedPriceList(context);
    const client = createTestClient(app, (await seedAccount(context)).testKey.raw);
    const delivery = 'mail_with_return_envelope';
    expect((await createMailed(client, { delivery, pages: 4, fields: SIGNATURE_PLACED })).status).toBe(201);
    expect((await createMailed(client, { delivery, pages: 3 })).status).toBe(201);
    expect((await createMailed(client, { delivery, pages: 4 })).code).toBe('page_limit_for_return_envelope');
    expect((await createMailed(client, { delivery, pages: 5, fields: SIGNATURE_PLACED })).code).toBe('page_limit_for_return_envelope');
    expect((await createMailed(client, { delivery: 'mail', pages: 5 })).status).toBe(201);
  });
});

describe('Lob tracking events', () => {
  it('keeps each event once under the request\'s account, and none for another mode', async () => {
    const context = startScenario(app, 7706);
    await seedPriceList(context);
    const account = await seedAccount(context);
    const { id } = await createMailed(createTestClient(app, account.testKey.raw));
    const event = { mode: 'test', requestID: id, lobEventID: 'evt_synthetic', type: 'letter.mailed', occurredAt: context.now } as const;
    const record = async (change: { mode?: 'live'; lobEventID?: string } = {}) =>
      app.transact({ role: 'pfp_provider', apiKeyHMAC: null }, async (tx) => recordOutboundEvent(tx, { ...event, ...change }));
    expect([await record(), await record(), await record({ mode: 'live', lobEventID: 'evt_other_mode' })]).toEqual([true, false, false]);
    expect(await app.sql('select account_id, request_id, type from outbound_events')).toEqual([{ account_id: account.accountID, request_id: id, type: 'letter.mailed' }]);
  });
});

// pdf-lib writes standard-font text as hex strings.
const toHex = (text: string): string => Array.from(text, (character) => character.charCodeAt(0).toString(16).padStart(2, '0')).join('').toUpperCase();

describe('the cover sheet return address', () => {
  it('prints MAIL_FROM_ADDRESS, and refuses a live create without it before any paid call while test mode still works', async () => {
    const calls = answerVerification('deliverable');
    const { client, accountID, testClient } = await arrangeLive(7707);
    const created = await createMailed(client);
    expect(created.status).toBe(201);
    const served = await app.files.request(`${TEST_ORIGINS.files}${new URL(created.pdfURL).pathname}`);
    const stamped = await PDFDocument.load(new Uint8Array(await served.arrayBuffer()));
    const cover = readPageContents(stamped, stamped.getPage(0)).join('\n').toUpperCase();
    expect([TEST_MAIL_FROM.line1, 'Testville, KY 40403', 'Placeholder'].map((text) => cover.includes(toHex(text)))).toEqual([true, true, false]);
    app.returnAddress.address = null;
    expect(await createMailed(client)).toMatchObject({ status: 500, code: 'service_misconfigured' });
    expect(calls()).toBe(1);
    expect(await countRows(accountID)).toEqual({ requests: 1, charges: 1 });
    expect((await createMailed(testClient)).status).toBe(201);
  });
});
