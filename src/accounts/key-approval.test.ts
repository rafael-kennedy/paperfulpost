// Keys an agent asks for and a person approves. Breaks when a
// key works before it is approved, or lands on any account but the
// approver's; when an altered, expired or used link is taken; or when
// anyone but a signed-in person in test mode can approve.
import { describe, expect, it } from 'vitest';
import { KEY_APPROVAL_PATH } from '@/accounts/accounts-shared';
import { AUDIT_API_KEY_CREATED } from '@/audit/audit-shared';
import { MINUTE } from '@/clock/clock-contract';
import { decodeBase64URL, encodeBase64URL } from '@/crypto/crypto-contract';
import { RATE_LIMIT_RULES } from '@/rate-limits/rate-limits-contract';
import { callDashboard, seedSignedInAccount } from '@/test-utils/dashboard-client';
import { startScenario } from '@/test-utils/scenario';
import { TEST_ORIGINS, useTestApp } from '@/test-utils/setup-app';
import { createTestClient, errorCode } from '@/test-utils/test-client';

const app = useTestApp();

async function startApproval(name = 'Invoice bot'): Promise<{ readonly key: string; readonly approval: string }> {
  const started = await createTestClient(app, null).post('/v1/api_key_approvals', { json: { name } });
  expect(started.status).toBe(201);
  const url = new URL(String(started.body['approval_url']));
  expect([url.origin, url.pathname]).toEqual([TEST_ORIGINS.app, KEY_APPROVAL_PATH]);
  return { key: String(started.body['key']), approval: new URLSearchParams(url.hash.slice(1)).get('approval') ?? '' };
}

async function approve(approval: string, token: string | null, mode = 'test') {
  return callDashboard(app, { method: 'POST', path: `/${mode}/api_key_approvals/approve` }, { token, json: { approval } });
}

describe('key approvals', () => {
  it('turns the key on for the approver\'s account, and only once approved', async () => {
    const signed = await seedSignedInAccount(app, startScenario(app, 1801));
    const { key, approval } = await startApproval();
    expect(approval).not.toContain(key);
    expect(errorCode(await createTestClient(app, key).get('/v1/balance'))).toBe('invalid_api_key');

    const opened = await callDashboard(app, { method: 'POST', path: '/test/api_key_approvals/read' }, { token: signed.token, json: { approval } });
    expect(opened.body).toEqual({ name: 'Invoice bot', hint: key.slice(-4) });
    expect(errorCode(await createTestClient(app, key).get('/v1/balance'))).toBe('invalid_api_key');

    expect((await approve(approval, signed.token)).status).toBe(200);
    expect((await createTestClient(app, key).get('/v1/balance')).status).toBe(200);
    const [row] = await app.sql<{ id: string }>('select id, account_id, mode, name from api_keys where name = $1', ['Invoice bot']);
    expect(row).toMatchObject({ account_id: signed.account.accountID, mode: 'test' });
    expect(await app.sql('select account_id from audit_events where action = $1 and subject_id = $2', [AUDIT_API_KEY_CREATED, row?.id]))
      .toEqual([{ account_id: signed.account.accountID }]);
  });

  it('refuses a link with no session, in live mode, altered, expired, or used before', async () => {
    const context = startScenario(app, 1802);
    const signed = await seedSignedInAccount(app, context);
    const other = await seedSignedInAccount(app, context);
    const { key, approval } = await startApproval();
    expect(errorCode(await approve(approval, null))).toBe('not_signed_in');
    expect((await approve(approval, signed.token, 'live')).status).not.toBe(200);
    const [payload = '', signature = ''] = approval.split('.');
    const renamed = encodeBase64URL(new TextEncoder().encode(new TextDecoder().decode(decodeBase64URL(payload)).replace('Invoice bot', 'Payroll bot')));
    expect(errorCode(await approve(`${renamed}.${signature}`, signed.token))).toBe('link_invalid');
    expect(errorCode(await createTestClient(app, key).get('/v1/balance'))).toBe('invalid_api_key');

    expect((await approve(approval, signed.token)).status).toBe(200);
    expect(errorCode(await approve(approval, other.token))).toBe('link_invalid');
    const [row] = await app.sql<{ id: string }>('select id from api_keys where name = $1', ['Invoice bot']);
    expect((await callDashboard(app, { method: 'POST', path: `/test/api_keys/${row?.id ?? ''}/revoke` }, { token: signed.token })).status).toBe(200);
    expect(errorCode(await approve(approval, signed.token))).toBe('link_invalid');
    expect(errorCode(await createTestClient(app, key).get('/v1/balance'))).toBe('invalid_api_key');

    const late = await startApproval('Late bot');
    app.clock.advance(30 * MINUTE);
    expect(errorCode(await approve(late.approval, signed.token))).toBe('link_invalid');
  });

  it('limits the keyless start call by connection, and refuses a name that hides text', async () => {
    const client = createTestClient(app, null);
    expect((await client.post('/v1/api_key_approvals', { json: { name: 'Invoice\u202Ebot' } })).status).toBe(400);
    for (let call = 1; call < RATE_LIMIT_RULES.RL_API_CONNECTION.limit; call += 1) await client.post('/v1/api_key_approvals', { json: {} });
    expect(errorCode(await client.post('/v1/api_key_approvals', { json: { name: 'One more' } }))).toBe('rate_limited');
  });
});
