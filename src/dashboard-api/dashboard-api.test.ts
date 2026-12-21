// Breakage alarms for the dashboard API: the session is the only way in
// (not a key, not a password-only session with MFA on), the Origin check
// holds for every state-changing call, each mode is held to itself, what
// the dashboard does is attributed to the account user, keys can be made
// and revoked only here, and a rotated webhook secret overlaps for 24
// hours.
import { describe, expect, it } from 'vitest';
import { accountSessionsTable, accountUsersTable } from '@/auth/auth-schema';
import { generateAccountSession } from '@/auth/generate-account-session';
import { generateAccountUser, generateAccountUserWithMFA } from '@/auth/generate-account-user';
import { HOUR } from '@/clock/clock-contract';
import { generateRandomToken, signStandardWebhook } from '@/crypto/crypto-contract';
import { computeSessionHMAC } from '@/http/http-contract';
import { insertGeneratedRow } from '@/seed/insert-generated-row';
import { seedAccount, seedPriceList, seedRequest, type ScenarioContext, type SeededAccount } from '@/seed/scenarios/scenario-builders';
import { startScenario } from '@/test-utils/scenario';
import { TEST_API_SECRETS, TEST_ORIGINS, useTestApp } from '@/test-utils/setup-app';
import { createTestClient, errorCode, type APIResponse } from '@/test-utils/test-client';
import { createRequestThroughAPI, registerReceiver } from '@/test-utils/webhook-fixtures';

const app = useTestApp();

type DashboardCall = { readonly json?: unknown; readonly origin?: string | null; readonly token?: string | null; readonly bearer?: string };

// The dashboard page's calls: the session cookie, the app Origin and JSON.
async function callDashboard(method: string, path: string, options: DashboardCall): Promise<APIResponse> {
  const headers = new Headers({ 'cf-connecting-ip': '198.51.100.20' });
  const origin = options.origin === undefined ? TEST_ORIGINS.app : options.origin;
  if (origin !== null) headers.set('origin', origin);
  if (options.token !== undefined && options.token !== null) headers.set('cookie', `__Host-pfp_session=${options.token}`);
  if (options.bearer !== undefined) headers.set('authorization', `Bearer ${options.bearer}`);
  if (method !== 'GET') headers.set('content-type', 'application/json');
  const response = await app.api.request(`${TEST_ORIGINS.app}/dashboard/api${path}`, {
    method, headers, body: method === 'GET' ? null : JSON.stringify(options.json ?? {}),
  });
  const text = await response.text();
  return { status: response.status, headers: response.headers, body: (text === '' ? {} : JSON.parse(text)) as Record<string, unknown> };
}

type Signed = { readonly account: SeededAccount; readonly userID: string; readonly token: string };

// An account with its user signed in: a session row holding the HMAC of a
// fresh token, as the auth Worker writes one.
async function signInAccount(context: ScenarioContext, options: { readonly mfa?: boolean; readonly mfaVerified?: boolean } = {}): Promise<Signed> {
  const account = await seedAccount(context);
  const user = (options.mfa === true ? generateAccountUserWithMFA : generateAccountUser)({ accountID: account.accountID }, context.rng);
  await insertGeneratedRow(app.sql, accountUsersTable, user);
  const token = generateRandomToken();
  const now = app.clock.now();
  await insertGeneratedRow(app.sql, accountSessionsTable, generateAccountSession({
    userID: user.id, accountID: account.accountID, tokenHMAC: await computeSessionHMAC(TEST_API_SECRETS.sessionPepper, token),
    createdAt: now, expiresAt: new Date(now.getTime() + 7 * 24 * HOUR), idleExpiresAt: new Date(now.getTime() + HOUR),
    mfaVerifiedAt: options.mfaVerified === true ? now : null,
  }, context.rng));
  return { account, userID: user.id, token };
}

describe('dashboard API', () => {
  it('lets in only a signed-in session past its second factor, never a key or a missing cookie', async () => {
    const context = startScenario(app, 31);
    const signed = await signInAccount(context);
    const list = '/test/v1/signature_requests';
    expect((await callDashboard('GET', list, { token: signed.token })).status).toBe(200);
    expect(errorCode(await callDashboard('GET', list, { token: null }))).toBe('not_signed_in');
    expect(errorCode(await callDashboard('GET', list, { token: 'not-a-session' }))).toBe('not_signed_in');
    expect(errorCode(await callDashboard('GET', list, { bearer: signed.account.testKey.raw }))).toBe('not_signed_in');
    // MFA on and only the password given: no identity, so 401.
    const pending = await signInAccount(context, { mfa: true });
    expect(errorCode(await callDashboard('GET', list, { token: pending.token }))).toBe('not_signed_in');
    const verified = await signInAccount(context, { mfa: true, mfaVerified: true });
    expect((await callDashboard('GET', list, { token: verified.token })).status).toBe(200);
    // Live mode does not exist yet: signed in, but refused.
    expect(errorCode(await callDashboard('GET', '/live/v1/signature_requests', { token: signed.token }))).toBe('live_mode_unavailable');
    expect(errorCode(await callDashboard('GET', '/prod/v1/signature_requests', { token: signed.token }))).toBe('route_not_found');
  });

  it('refuses a state-changing call without the app Origin', async () => {
    const signed = await signInAccount(startScenario(app, 32));
    for (const origin of [null, 'https://evil.example.com']) {
      const response = await callDashboard('POST', '/test/api_keys', { token: signed.token, origin, json: { name: 'CSRF' } });
      expect(errorCode(response)).toBe('csrf_rejected');
    }
    expect(await app.sql('select id from api_keys where name = $1', ['CSRF'])).toEqual([]);
  });

  it('shows one account only its own requests, and attributes a dashboard cancel to the account user', async () => {
    const context = startScenario(app, 33);
    const a = await signInAccount(context);
    const b = await signInAccount(context);
    const requestA = await seedRequest(context, a.account, { status: 'awaiting_signer' });
    const requestB = await seedRequest(context, b.account, { status: 'awaiting_signer' });
    const listed = await callDashboard('GET', '/test/v1/signature_requests', { token: a.token });
    expect((listed.body['data'] as { id: string }[]).map((row) => row.id)).toEqual([requestA.requestID]);
    expect(errorCode(await callDashboard('POST', `/test/v1/signature_requests/${requestB.requestID}/cancel`, { token: a.token }))).toBe('resource_missing');

    const canceled = await callDashboard('POST', `/test/v1/signature_requests/${requestA.requestID}/cancel`, { token: a.token });
    expect(canceled.status, JSON.stringify(canceled.body)).toBe(200);
    expect(await app.sql('select actor from custody_events where request_id = $1 order by seq desc limit 1', [requestA.requestID]))
      .toEqual([{ actor: `account_user:${a.userID}` }]);
  });

  it('pushes the idle expiry out on each call, and a session idle past it is signed out', async () => {
    const signed = await signInAccount(startScenario(app, 34));
    app.clock.advance(HOUR / 2);
    expect((await callDashboard('GET', '/test/v1/events', { token: signed.token })).status).toBe(200);
    const [row] = await app.sql<{ idle: Date }>('select idle_expires_at as idle from account_sessions');
    expect(row?.idle.getTime()).toBe(app.clock.now().getTime() + 12 * HOUR);
    app.clock.advance(12 * HOUR + 1000);
    expect(errorCode(await callDashboard('GET', '/test/v1/events', { token: signed.token }))).toBe('not_signed_in');
  });

  it('makes a key that works once and is audited to the user, revokes it, and makes no key for another caller', async () => {
    const signed = await signInAccount(startScenario(app, 35));
    const created = await callDashboard('POST', '/test/api_keys', { token: signed.token, json: { name: 'CI' } });
    expect(created.status, JSON.stringify(created.body)).toBe(201);
    const rawKey = String(created.body['key']);
    expect(rawKey).toMatch(/^pfp_test_/u);
    expect((await createTestClient(app, rawKey).get('/v1/events')).status).toBe(200);
    const listed = await callDashboard('GET', '/test/api_keys', { token: signed.token });
    expect((listed.body['data'] as { name: string; key: string | null }[]).map((row) => [row.name, row.key])).toContainEqual(['CI', null]);

    const keyID = String(created.body['id']);
    expect((await callDashboard('POST', `/test/api_keys/${keyID}/revoke`, { token: signed.token })).status).toBe(200);
    expect(errorCode(await createTestClient(app, rawKey).get('/v1/events'))).toBe('invalid_api_key');
    expect(await app.sql('select action, actor_kind, actor_id from audit_events where subject_id = $1 order by action', [keyID])).toEqual([
      { action: 'AUDIT_API_KEY_CREATED', actor_kind: 'account_user', actor_id: signed.userID },
      { action: 'AUDIT_API_KEY_REVOKED', actor_kind: 'account_user', actor_id: signed.userID },
    ]);
    // An API key reaches neither function.
    const asKey = await app.callAs({ role: 'pfp_app', apiKeyHMAC: signed.account.testKey.hmac, text: `select api_key_create('x', 'hmac', 'abcd')` });
    expect(asKey.code).toBe('ERR_NOT_SIGNED_IN');
  });

  it('signs with both secrets for 24 hours after a rotation, then with the new one only, and lists the deliveries', async () => {
    const context = startScenario(app, 36);
    await seedPriceList(context);
    const signed = await signInAccount(context);
    const client = createTestClient(app, signed.account.testKey.raw);
    const receiver = await registerReceiver(app, client, { url: 'https://hooks.example.com/rotate' });
    const rotated = await callDashboard('POST', `/test/webhook_endpoints/${receiver.endpointID}/rotate_secret`, { token: signed.token });
    expect(rotated.status, JSON.stringify(rotated.body)).toBe(200);
    const newSecret = String(rotated.body['secret']);
    expect(newSecret).not.toBe(receiver.secret);

    const signaturesOf = async (secret: string, index: number): Promise<string> => {
      const delivery = receiver.received[index];
      if (delivery === undefined) throw new TypeError('no delivery');
      return signStandardWebhook(secret, {
        id: delivery.headers.get('webhook-id') ?? '', timestamp: Number(delivery.headers.get('webhook-timestamp')), body: new TextEncoder().encode(delivery.text),
      });
    };
    await createRequestThroughAPI(client);
    await app.webhooks.drain();
    expect(receiver.received[0]?.headers.get('webhook-signature')).toBe(`${await signaturesOf(newSecret, 0)} ${await signaturesOf(receiver.secret, 0)}`);

    expect(String(rotated.body['previous_secret_expires'])).toBe(new Date(app.clock.now().getTime() + 24 * HOUR).toISOString());
    app.clock.advance(24 * HOUR + 1000);
    await createRequestThroughAPI(client);
    await app.webhooks.drain();
    expect(receiver.received[1]?.headers.get('webhook-signature')).toBe(await signaturesOf(newSecret, 1));
    // The user was away for the day; their session is kept alive for the list.
    await app.sql('update account_sessions set idle_expires_at = expires_at');

    const deliveries = await callDashboard('GET', `/test/webhook_endpoints/${receiver.endpointID}/deliveries`, { token: signed.token });
    expect((deliveries.body['data'] as { status: string; event_type: string }[]).map((row) => [row.status, row.event_type])).toEqual([
      ['succeeded', 'signature_request.created'], ['succeeded', 'signature_request.created'],
    ]);
    expect(await app.sql(`select actor_kind from audit_events where action = 'AUDIT_WEBHOOK_SECRET_ISSUED' order by at`))
      .toEqual([{ actor_kind: 'api_key' }, { actor_kind: 'account_user' }]);
  });
});
