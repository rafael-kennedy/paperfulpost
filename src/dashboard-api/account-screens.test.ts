// Breakage alarms for the balance, settings, close and release screens
// against the real API: every answer they read parses with their schema,
// each mode keeps its own embed origins, and the settings writes refuse an
// API key and a plain http live origin.
import { afterEach, describe, expect, it, vi } from 'vitest';
import { accountCloseCheckSchema, accountExportViewSchema } from '@/account-close/account-close-shared';
import { accountProfileViewSchema, embedOriginListSchema, lowBalanceViewSchema } from '@/accounts/accounts-shared';
import { balanceViewSchema } from '@/billing/billing-shared';
import { legalDocumentListSchema } from '@/legal/legal-shared';
import { topUpListSchema, topUpViewSchema } from '@/payments/payments-shared';
import { seedPriceList } from '@/seed/scenarios/scenario-builders';
import { seedCurrentLegalDocuments } from '@/seed/scenarios/seed-live-readiness';
import { callDashboard, seedSignedInAccount } from '@/test-utils/dashboard-client';
import { startScenario } from '@/test-utils/scenario';
import { TEST_ORIGINS, useTestApp } from '@/test-utils/setup-app';
import { answerStripeCheckout } from '@/test-utils/stripe-fixtures';
import { dashboardAPI, type APICall } from '@/web/api-client';

const app = useTestApp();

afterEach(() => {
  vi.unstubAllGlobals();
});

function openBrowser(token: string): void {
  vi.stubGlobal('window', { location: { assign: vi.fn() } });
  vi.stubGlobal('fetch', async (url: string, init: RequestInit) => {
    const headers = new Headers(init.headers);
    headers.set('cookie', `__Host-pfp_session=${token}`);
    if (init.method === 'POST') headers.set('origin', TEST_ORIGINS.app);
    return app.api.request(`${TEST_ORIGINS.app}${url}`, { ...init, headers });
  });
}

function unwrap<T>(answer: APICall<T>): T {
  if (answer.kind === 'error') throw new TypeError(`dashboard answered ${answer.code}`);
  return answer.value;
}

const test = { mode: 'test' } as const;

describe('account screens', () => {
  it('parses every answer the balance, settings and close screens read', async () => {
    const context = startScenario(app, 1520);
    await seedPriceList(context);
    await seedCurrentLegalDocuments(context);
    const signed = await seedSignedInAccount(app, context);
    openBrowser(signed.token);
    answerStripeCheckout(app);

    unwrap(await dashboardAPI.get({ ...test, path: '/v1/balance' }, balanceViewSchema));
    const opened = unwrap(await dashboardAPI.post({ ...test, path: '/top_ups', body: { amount_cents: 2500 } }, topUpViewSchema));
    expect(opened.checkout_url).not.toBeNull();
    expect(unwrap(await dashboardAPI.get({ ...test, path: '/top_ups' }, topUpListSchema)).data).toHaveLength(1);
    unwrap(await dashboardAPI.get({ ...test, path: '/account_profile' }, accountProfileViewSchema));
    const documents = unwrap(await dashboardAPI.get({ ...test, path: '/legal_documents' }, legalDocumentListSchema)).data;
    unwrap(await dashboardAPI.post({ ...test, path: '/legal_acceptances', body: { documents: documents.map((document) => document.id) } }, legalDocumentListSchema));
    unwrap(await dashboardAPI.get({ ...test, path: '/account_close' }, accountCloseCheckSchema));
    unwrap(await dashboardAPI.post({ ...test, path: '/account_exports' }, accountExportViewSchema));
  });

  it('sets the low balance threshold and clears it', async () => {
    const signed = await seedSignedInAccount(app, startScenario(app, 1521));
    openBrowser(signed.token);
    for (const cents of [1500, null]) {
      expect(unwrap(await dashboardAPI.post({ ...test, path: '/low_balance', body: { low_balance_cents: cents } }, lowBalanceViewSchema)))
        .toEqual({ low_balance_cents: cents });
      expect(unwrap(await dashboardAPI.get({ ...test, path: '/low_balance' }, lowBalanceViewSchema))).toEqual({ low_balance_cents: cents });
    }
    const negative = await dashboardAPI.post({ ...test, path: '/low_balance', body: { low_balance_cents: -1 } }, lowBalanceViewSchema);
    expect(negative).toMatchObject({ kind: 'error', code: 'setting_invalid' });
  });

  it('adds and removes embed origins per account, from a session only', async () => {
    const context = startScenario(app, 1522);
    const signed = await seedSignedInAccount(app, context);
    const other = await seedSignedInAccount(app, context);
    openBrowser(signed.token);
    const path = { ...test, path: '/embed_origins' };
    const added = unwrap(await dashboardAPI.post({ ...path, body: { origin: 'https://App.Caller-Fixture.net' } }, embedOriginListSchema));
    expect(added.data).toContain('https://app.caller-fixture.net');
    expect(await dashboardAPI.post({ ...path, body: { origin: 'http://caller-fixture.net' } }, embedOriginListSchema))
      .toMatchObject({ kind: 'error', code: 'setting_invalid' });
    const read = { method: 'GET', path: '/test/embed_origins' };
    expect((await callDashboard(app, read, { token: other.token })).body['data']).not.toContain('https://app.caller-fixture.net');
    expect((await callDashboard(app, { method: 'POST', path: '/test/embed_origins' }, { bearer: 'pfp_test_synthetic', json: { origin: 'https://x.example.com' } })).status)
      .toBe(401);
    const removed = unwrap(await dashboardAPI.post({ ...test, path: '/embed_origins/remove', body: { origin: 'https://app.caller-fixture.net' } }, embedOriginListSchema));
    expect(removed.data).not.toContain('https://app.caller-fixture.net');
  });
});
