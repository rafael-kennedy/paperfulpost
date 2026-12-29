// Breakage alarms for serving the dashboard: every screen's path, a detail
// path and the Checkout return load the page, under a CSP that runs only
// this origin's scripts and refuses framing.
import { describe, expect, it } from 'vitest';
import { TEST_ORIGINS, useTestApp } from '@/test-utils/setup-app';

const app = useTestApp();

describe('dashboard page', () => {
  it('serves every screen with the security headers', async () => {
    for (const path of ['/', '/keys', '/webhooks', '/requests/sr_example', '/events', '/balance?mode=test&checkout=success', '/settings']) {
      const response = await app.api.request(`${TEST_ORIGINS.app}${path}`);
      expect(response.status, path).toBe(200);
      expect(await response.text()).toContain('dashboard page');
      expect(response.headers.get('content-security-policy')).toContain("script-src 'self';");
      expect(response.headers.get('content-security-policy')).toContain("frame-ancestors 'none'");
    }
  });
});
