// The go-live gate, held by the database for keys and sessions alike.
// Breaks when a live key, request, endpoint or charge can start before the
// current terms, DPA and AUP are accepted, the business profile is filled
// in and a live top-up is paid; when a live key skips step-up; when a
// newer document version stops blocking new live work; or when the gate
// starts blocking revocation, cancel, delete_data, refunds or settles.
import { describe, expect, it } from 'vitest';
import { AUDIT_API_KEY_CREATED, AUDIT_LEGAL_ACCEPTED } from '@/audit/audit-shared';
import { generateLegalDocument } from '@/legal/generate-legal-document';
import { legalDocumentsTable } from '@/legal/legal-schema';
import { topUpsTable } from '@/payments/payments-schema';
import { generateTopUp } from '@/payments/generate-top-up';
import { insertGeneratedRow } from '@/seed/insert-generated-row';
import { seedAPIKey, seedPriceList, seedRequest, type ScenarioContext } from '@/seed/scenarios/scenario-builders';
import { seedCurrentLegalDocuments, seedLiveReadiness } from '@/seed/scenarios/seed-live-readiness';
import { callDashboard, seedSignedInAccount } from '@/test-utils/dashboard-client';
import { makePlainPDF, pdfBlob } from '@/test-utils/make-documents';
import { startScenario } from '@/test-utils/scenario';
import { useTestApp } from '@/test-utils/setup-app';
import { createTestClient, errorCode } from '@/test-utils/test-client';
import { createRequestThroughAPI } from '@/test-utils/webhook-fixtures';

const app = useTestApp();

const PROFILE = {
  name: 'Synthetic Fixture Studio LLC', website: 'https://caller-fixture.net', support_contact: 'mailto:help@example.com',
  use_case: 'Lease renewals signed on paper by renters.',
};

async function enableLiveMode(): Promise<void> {
  await app.sql('update platform_settings set live_mode_enabled = true where id = 1');
}

async function publishNewerDPA(context: ScenarioContext): Promise<string> {
  const row = generateLegalDocument({ kind: 'dpa', effectiveAt: new Date(app.clock.now().getTime() - 60_000) }, context.rng);
  await insertGeneratedRow(app.sql, legalDocumentsTable, row);
  return row.id;
}

describe('the go-live gate', () => {
  it('issues a live key only once every checklist item holds, and only after step-up', async () => {
    await enableLiveMode();
    const context = startScenario(app, 401);
    await seedCurrentLegalDocuments(context);
    const signed = await seedSignedInAccount(app, context);
    const token = signed.token;
    const createLiveKey = async () => callDashboard(app, { method: 'POST', path: '/live/api_keys' }, { token, json: { name: 'Production' } });
    const status = async () => (await callDashboard(app, { method: 'GET', path: '/live/go_live' }, { token })).body;

    expect(errorCode(await createLiveKey())).toBe('live_not_ready');
    const documents = await callDashboard(app, { method: 'GET', path: '/live/legal_documents' }, { token });
    const ids = (documents.body['data'] as { id: string; accepted: boolean }[]).map((row) => row.id);
    expect(ids).toHaveLength(3);
    const accepted = await callDashboard(app, { method: 'POST', path: '/live/legal_acceptances' }, { token, json: { documents: ids } });
    expect((accepted.body['data'] as { accepted: boolean }[]).every((row) => row.accepted)).toBe(true);
    expect(errorCode(await createLiveKey())).toBe('live_not_ready');

    expect(errorCode(await callDashboard(app, { method: 'POST', path: '/live/account_profile' }, { token, json: { ...PROFILE, support_contact: 'javascript:alert(1)' } })))
      .toBe('parameter_invalid');
    expect((await callDashboard(app, { method: 'POST', path: '/live/account_profile' }, { token, json: PROFILE })).body).toMatchObject(PROFILE);
    expect(await status()).toMatchObject({ live_ready: false, checklist: { legal_documents: true, business_profile: true, live_top_up: false } });
    expect(errorCode(await createLiveKey())).toBe('live_not_ready');

    await insertGeneratedRow(app.sql, topUpsTable, generateTopUp({ accountID: signed.account.accountID, mode: 'live', paidAt: app.clock.now() }, context.rng));
    expect(await status()).toMatchObject({ live_ready: true, frozen: false, live_mode_enabled: true });
    expect(errorCode(await createLiveKey())).toBe('step_up_required');

    await app.sql('update account_sessions set step_up_at = $1', [app.clock.now()]);
    const created = await createLiveKey();
    expect(created.status, JSON.stringify(created.body)).toBe(201);
    expect(String(created.body['key'])).toMatch(/^pfp_live_/u);
    expect((await createTestClient(app, String(created.body['key'])).get('/v1/events')).status).toBe(200);
    const audited = await app.sql(`select action, actor_kind from audit_events where action = any($1::text[]) and mode is distinct from 'test' order by action`,
      [[AUDIT_API_KEY_CREATED, AUDIT_LEGAL_ACCEPTED]]);
    expect(audited).toEqual([
      { action: AUDIT_API_KEY_CREATED, actor_kind: 'account_user' },
      ...Array.from({ length: 3 }, () => ({ action: AUDIT_LEGAL_ACCEPTED, actor_kind: 'account_user' })),
    ]);
  });

  it('blocks new live work under a newer DPA through a key and a session, but never revocation, cancel, delete_data or refunds', async () => {
    await enableLiveMode();
    const context = startScenario(app, 402);
    await seedPriceList(context);
    const signed = await seedSignedInAccount(app, context, { steppedUp: true });
    const accountID = signed.account.accountID;
    await seedLiveReadiness(context, { accountID, userID: signed.userID });
    const liveKey = await seedAPIKey(context, signed.account, 'live');
    const client = createTestClient(app, liveKey.raw);
    const open = await seedRequest(context, signed.account, { status: 'awaiting_signer', mode: 'live' });
    const closed = await seedRequest(context, signed.account, { status: 'completed', mode: 'live', overrides: { outcome: 'signed' } });
    await createRequestThroughAPI(client);

    const newer = await publishNewerDPA(context);
    expect(errorCode(await client.post('/v1/webhook_endpoints', { json: { url: 'https://hooks.caller-fixture.net/live' } }))).toBe('live_not_ready');
    const form = new FormData();
    form.set('file', pdfBlob(makePlainPDF(2)));
    form.set('signer[name]', 'Test Signer');
    expect(errorCode(await client.post('/v1/signature_requests', { form }))).toBe('live_not_ready');
    expect(await app.callAs({ role: 'pfp_app', apiKeyHMAC: liveKey.hmac, text: `select * from ledger_append($1, 'live', 'charge', -100, $2, null, null, null)`, params: [accountID, open.requestID] }))
      .toMatchObject({ code: 'ERR_LIVE_NOT_READY' });
    const session = { token: signed.token };
    expect(errorCode(await callDashboard(app, { method: 'POST', path: '/live/api_keys' }, { ...session, json: { name: 'Second' } }))).toBe('live_not_ready');
    expect(errorCode(await callDashboard(app, { method: 'POST', path: '/live/v1/webhook_endpoints' }, { ...session, json: { url: 'https://hooks.caller-fixture.net/s' } })))
      .toBe('live_not_ready');
    expect((await callDashboard(app, { method: 'GET', path: '/live/go_live' }, session)).body).toMatchObject({ live_ready: false, checklist: { legal_documents: false } });

    expect((await client.post(`/v1/signature_requests/${open.requestID}/cancel`)).status).toBe(200);
    expect((await client.post(`/v1/signature_requests/${closed.requestID}/delete_data`)).status).toBe(200);
    expect(await app.callAs({ role: 'pfp_app', apiKeyHMAC: liveKey.hmac, text: `select entry_id from ledger_append($1, 'live', 'refund', 100, $2, null, null, null)`, params: [accountID, open.requestID] }))
      .toMatchObject({ code: null });
    expect((await callDashboard(app, { method: 'POST', path: `/live/api_keys/${liveKey.id}/revoke` }, session)).status).toBe(200);

    await callDashboard(app, { method: 'POST', path: '/live/legal_acceptances' }, { ...session, json: { documents: [newer] } });
    const endpoint = await callDashboard(app, { method: 'POST', path: '/live/v1/webhook_endpoints' }, { ...session, json: { url: 'https://hooks.caller-fixture.net/s' } });
    expect(endpoint.status, JSON.stringify(endpoint.body)).toBe(201);
    expect(await app.sql('select count(*)::int as n from api_keys where account_id = $1 and mode = $2 and revoked_at is null', [accountID, 'live']))
      .toEqual([{ n: 0 }]);
  });
});
