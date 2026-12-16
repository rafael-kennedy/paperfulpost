// Breakage alarms for the unit 0 changes to http-security.ts (R3-4):
// framing is denied unless a route passes origins, a framed route drops
// X-Frame-Options, and the CSRF check holds the cookie routes to their own
// origin and JSON.
import { Hono } from 'hono';
import { describe, expect, it } from 'vitest';
import { checkCSRF, securityHeaders } from '@/server/http-security';

async function headersFor(options: Parameters<typeof securityHeaders>[0]): Promise<Headers> {
  const app = new Hono();
  app.use(securityHeaders(options));
  app.get('/signer', (c) => c.text('ok'));
  return (await app.fetch(new Request('https://api.test/signer'))).headers;
}

describe('security headers and CSRF', () => {
  it("denies framing by default and frames only the listed origins when a route passes them", async () => {
    const denied = await headersFor({ extraScriptSources: [] });
    expect(denied.get('content-security-policy')).toContain("frame-ancestors 'none'");
    expect(denied.get('x-frame-options')).toBe('DENY');
    const none = await headersFor({ extraScriptSources: [], frameAncestors: [] });
    expect(none.get('content-security-policy')).toContain("frame-ancestors 'none'");
    expect(none.get('x-frame-options')).toBe('DENY');
    const framed = await headersFor({ extraScriptSources: [], frameAncestors: ['https://app.example.com', 'http://localhost:5173'], noReferrer: true });
    expect(framed.get('content-security-policy')).toContain('frame-ancestors https://app.example.com http://localhost:5173;');
    expect(framed.get('x-frame-options')).toBeNull();
    expect(framed.get('referrer-policy')).toBe('no-referrer');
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
