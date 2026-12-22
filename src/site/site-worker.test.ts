// Breakage alarms for the site Worker (plan 0003): Markdown only for a
// client that names it, Vary and the security headers on every response,
// the docs' own CSP, no twin for odd paths, and the rate limit.
import { describe, expect, it } from 'vitest';
import siteWorker, { canonicalRedirect, prefersMarkdown, serveSite, twinPathOf } from '@/site/site-worker';

const FILES: Readonly<Record<string, { readonly body: string; readonly type: string }>> = {
  '/pricing/': { body: '<html>pricing</html>', type: 'text/html' },
  '/pricing.md': { body: '# Pricing', type: 'application/octet-stream' },
  '/docs/quickstart': { body: '<html>docs</html>', type: 'text/html' },
  '/docs/quickstart.md': { body: '# Quickstart', type: 'application/octet-stream' },
};

const assets = {
  fetch: async (request: Request) => {
    const file = FILES[new URL(request.url).pathname];
    if (file === undefined) return new Response('<html>404</html>', { status: 404, headers: { 'content-type': 'text/html' } });
    return new Response(file.body, { headers: { 'content-type': file.type } });
  },
};

function get(path: string, accept: string): Promise<Response> {
  return serveSite(new Request(`https://paperfulpost.com${path}`, { headers: { accept } }), assets);
}

const BROWSER = 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8';

function expectSecurityHeaders(response: Response) {
  expect(response.headers.get('vary')).toBe('Accept');
  expect(response.headers.get('strict-transport-security')).toContain('max-age=31536000');
  expect(response.headers.get('x-content-type-options')).toBe('nosniff');
  expect(response.headers.get('x-frame-options')).toBe('DENY');
  expect(response.headers.get('referrer-policy')).toBe('same-origin');
  expect(response.headers.get('content-security-policy')).toContain("frame-ancestors 'none'");
}

describe('site Worker', () => {
  it('serves the Markdown twin to a client that asks for it', async () => {
    const response = await get('/pricing/', 'text/markdown, text/html, */*');
    expect(await response.text()).toBe('# Pricing');
    expect(response.headers.get('content-type')).toBe('text/markdown; charset=utf-8');
    expectSecurityHeaders(response);
  });

  it('serves HTML to browsers, */* and clients that rank HTML higher, with a Link to the twin', async () => {
    for (const accept of [BROWSER, '*/*', 'text/html;q=1, text/markdown;q=0.5', '']) {
      const response = await get('/pricing/', accept);
      expect(await response.text(), accept).toBe('<html>pricing</html>');
      expect(response.headers.get('link')).toBe('</pricing.md>; rel="alternate"; type="text/markdown"');
      expect(response.headers.get('content-security-policy')).toContain("script-src 'none'");
      expectSecurityHeaders(response);
    }
  });

  it('gives docs pages their own CSP and their Markdown twins', async () => {
    const html = await get('/docs/quickstart', BROWSER);
    expect(html.headers.get('content-security-policy')).toContain("script-src 'self' 'unsafe-inline'");
    const markdown = await get('/docs/quickstart', 'text/markdown');
    expect(await markdown.text()).toBe('# Quickstart');
  });

  it('serves the 404 page with status 404 and the same headers', async () => {
    const response = await get('/missing/', BROWSER);
    expect(response.status).toBe(404);
    expectSecurityHeaders(response);
  });

  it('sends www to the canonical host, keeping the path', () => {
    const response = canonicalRedirect(new Request('https://www.paperfulpost.com/pricing/?a=1'));
    expect(canonicalRedirect(new Request('https://paperfulpost.com/'))).toBeUndefined();
    expect([response?.status, response?.headers.get('location')]).toEqual([301, 'https://paperfulpost.com/pricing/?a=1']);
  });

  it('has no twin for a .md path, a .. path or an encoded separator', () => {
    expect(twinPathOf('/pricing.md')).toBeUndefined();
    expect(twinPathOf('/a/..%2f..%2fsecret')).toBeUndefined();
    expect(twinPathOf('/a%5cb')).toBeUndefined();
    expect(twinPathOf('/')).toBe('/index.md');
    expect(twinPathOf('/pricing')).toBe('/pricing.md');
    expect(prefersMarkdown('text/markdown;q=0')).toBe(false);
  });

  it('answers 429 once the connection is over its rate limit', async () => {
    const env = { ASSETS: assets, RL_SITE_CONNECTION: { limit: async () => ({ success: false }) } };
    const response = await siteWorker.fetch(new Request('https://paperfulpost.com/pricing/'), env);
    expect(response.status).toBe(429);
    expect(response.headers.get('vary')).toBe('Accept');
  });
});
