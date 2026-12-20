// Breakage alarms for the unit 0 changes to http-security.ts (R3-4):
// framing is denied unless a route passes origins, a framed route drops
// X-Frame-Options, and the CSRF check holds the cookie routes to their own
// origin and JSON.
import { Hono } from 'hono';
import { describe, expect, it } from 'vitest';
import { checkCSRF, securityHeaders } from '@/server/http-security';

type RouteSettings = { readonly frameAncestors?: readonly string[]; readonly connectSources?: readonly string[] };

// The route sets its framing the way the signer route does, through the
// context variables; options are what the Worker passes at startup.
async function headersFor(route: RouteSettings, options: Parameters<typeof securityHeaders>[0] = {}): Promise<Headers> {
  const app = new Hono();
  app.use(securityHeaders(options));
  app.get('/signer', (c) => {
    if (route.frameAncestors !== undefined) c.set('frameAncestors', route.frameAncestors);
    if (route.connectSources !== undefined) c.set('connectSources', route.connectSources);
    return c.text('ok');
  });
  return (await app.fetch(new Request('https://api.test/signer'))).headers;
}

describe('security headers and CSRF', () => {
  it('denies framing by default and frames only the listed, well-formed origins a route sets', async () => {
    const denied = await headersFor({});
    expect(denied.get('content-security-policy')).toContain("frame-ancestors 'none'");
    expect(denied.get('x-frame-options')).toBe('DENY');
    expect(denied.get('referrer-policy')).toBe('same-origin');
    const framed = await headersFor({ frameAncestors: ['https://app.example.com', 'http://localhost:5173', "https://x.test 'unsafe-inline'"], connectSources: ['https://files.example.com'] });
    expect(framed.get('content-security-policy')).toContain('frame-ancestors https://app.example.com http://localhost:5173;');
    expect(framed.get('content-security-policy')).toContain("connect-src 'self' https://files.example.com;");
    expect(framed.get('x-frame-options')).toBeNull();
  });

  it('sends no referrer when the Worker asks for it', async () => {
    expect((await headersFor({}, { noReferrer: true })).get('referrer-policy')).toBe('no-referrer');
  });

  it('refuses a state-changing signer request from another origin or without JSON', () => {
    const signerOrigin = 'https://api.test';
    const post = (headers: Record<string, string>) => new Request(`${signerOrigin}/signer/session`, { method: 'POST', headers, body: '{}' });
    expect(() => { checkCSRF(post({ origin: signerOrigin, 'content-type': 'application/json' }), signerOrigin); }).not.toThrow();
    expect(() => { checkCSRF(post({ origin: 'https://evil.example.com', 'content-type': 'application/json' }), signerOrigin); }).toThrow('ERR_CSRF_REJECTED');
    expect(() => { checkCSRF(post({ origin: signerOrigin, 'content-type': 'text/plain' }), signerOrigin); }).toThrow('ERR_CSRF_REJECTED');
    expect(() => { checkCSRF(post({ 'content-type': 'application/json' }), signerOrigin); }).toThrow('ERR_CSRF_REJECTED');
  });
});
