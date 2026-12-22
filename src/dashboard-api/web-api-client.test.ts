// Breakage alarms for the dashboard's client against the real API and auth
// apps: its reads parse the real answers, its POSTs pass the CSRF check,
// and only a missing session sends the browser to the sign in page (not a
// live call refused while live mode is off, which is also a 401).
import { afterEach, describe, expect, it, vi } from 'vitest';
import { noContentSchema, sessionSchema } from '@/auth/auth-shared';
import { goLiveStatusSchema } from '@/legal/legal-shared';
import { seedSignedInAccount } from '@/test-utils/dashboard-client';
import { startScenario } from '@/test-utils/scenario';
import { TEST_ORIGINS, useTestApp } from '@/test-utils/setup-app';
import { authAPI, dashboardAPI, SIGN_IN_PAGE } from '@/web/api-client';

const app = useTestApp();

afterEach(() => {
  vi.unstubAllGlobals();
});

// The client as in a browser on the app origin: relative URLs, the session
// cookie, and the Origin header on POSTs.
function openBrowser(token: string) {
  const assign = vi.fn();
  vi.stubGlobal('window', { location: { assign } });
  vi.stubGlobal('fetch', async (url: string, init: RequestInit) => {
    const headers = new Headers(init.headers);
    headers.set('cookie', `__Host-pfp_session=${token}`);
    if (init.method === 'POST') headers.set('origin', TEST_ORIGINS.app);
    return app.api.request(`${TEST_ORIGINS.app}${url}`, { ...init, headers });
  });
  return assign;
}

describe('dashboard API client', () => {
  it('reads the session and checklist, and redirects only once signed out', async () => {
    const signed = await seedSignedInAccount(app, startScenario(app, 41));
    const assign = openBrowser(signed.token);
    expect(await authAPI.get('/session', sessionSchema)).toMatchObject({ kind: 'ok' });
    expect(await dashboardAPI.get({ mode: 'test', path: '/go_live' }, goLiveStatusSchema)).toMatchObject({ kind: 'ok' });
    expect(await dashboardAPI.get({ mode: 'live', path: '/go_live' }, goLiveStatusSchema)).toMatchObject({ kind: 'error', code: 'live_mode_unavailable' });
    expect(assign).not.toHaveBeenCalled();
    expect(await authAPI.post({ path: '/sign-out' }, noContentSchema)).toMatchObject({ kind: 'ok' });
    expect(await dashboardAPI.get({ mode: 'test', path: '/go_live' }, goLiveStatusSchema)).toMatchObject({ kind: 'error', code: 'not_signed_in' });
    expect(assign).toHaveBeenCalledWith(SIGN_IN_PAGE);
  });
});
