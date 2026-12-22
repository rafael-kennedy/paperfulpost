// The API host serves key-authenticated calls only. Breaks when a session
// cookie could be set there (sign in, sign up, the signer session) or a
// session accepted there (a dashboard call or page), which would put a
// session on a second host.
import { describe, expect, it } from 'vitest';
import { LOCAL_BOT_PASS_TOKEN } from '@/bot-check/bot-check-shared';
import { callDashboard, seedSignedInAccount } from '@/test-utils/dashboard-client';
import { startScenario } from '@/test-utils/scenario';
import { useTestApp } from '@/test-utils/setup-app';
import { createTestClient } from '@/test-utils/test-client';

const app = useTestApp();

const API_ORIGIN = 'https://api.paperfulpost.test';

async function callAPIHost(path: string, init: { readonly method?: string; readonly cookie?: string; readonly json?: unknown } = {}): Promise<Response> {
  const headers = new Headers({ origin: API_ORIGIN, 'cf-connecting-ip': '198.51.100.30' });
  if (init.cookie !== undefined) headers.set('cookie', `__Host-pfp_session=${init.cookie}`);
  if (init.json !== undefined) headers.set('content-type', 'application/json');
  return app.api.request(`${API_ORIGIN}${path}`, { method: init.method ?? 'GET', headers, body: init.json === undefined ? null : JSON.stringify(init.json) });
}

describe('the API host', () => {
  it('answers a key, but never sets or accepts a session cookie', async () => {
    const signedIn = await seedSignedInAccount(app, startScenario(app, 9301));
    expect((await createTestClient(app, signedIn.account.testKey.raw).get('/v1/events')).status).toBe(200);
    expect((await callDashboard(app, { method: 'GET', path: '/test/api_keys' }, { token: signedIn.token })).status).toBe(200);

    const attempts = [
      await callAPIHost('/auth/api/sign-in', { method: 'POST', json: { email: 'someone@example.com', password: 'not a real password', botToken: LOCAL_BOT_PASS_TOKEN } }),
      await callAPIHost('/auth/api/sign-up', { method: 'POST', json: { email: 'someone@example.com', botToken: LOCAL_BOT_PASS_TOKEN } }),
      await callAPIHost('/dashboard/api/test/api_keys', { cookie: signedIn.token }),
      await callAPIHost('/dashboard/api/test/api_keys', { method: 'POST', cookie: signedIn.token, json: { name: 'From the API host' } }),
      await callAPIHost('/keys', { cookie: signedIn.token }),
      await callAPIHost('/signer/session', { method: 'POST', json: {} }),
    ];
    for (const response of attempts) {
      expect([response.status, response.headers.get('set-cookie')], response.url).toEqual([404, null]);
    }
    expect(await app.sql(`select count(*)::int as n from api_keys where name = 'From the API host'`)).toEqual([{ n: 0 }]);
  });
});
