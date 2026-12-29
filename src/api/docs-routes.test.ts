// The docs site under /docs: the site's clean URLs reach their built files
// (a break leaves every docs link dead), and only the docs get the looser
// style policy.
import { describe, expect, it } from 'vitest';
import { useTestApp } from '@/test-utils/setup-app';

const app = useTestApp();

async function get(path: string): Promise<Response> {
  return app.api.request(`https://api.paperfulpost.test${path}`);
}

describe('GET /docs', () => {
  it('serves the built pages at their clean URLs', async () => {
    expect((await get('/docs')).headers.get('location')).toBe('/docs/');
    for (const [path, body] of [['/docs/', 'docs home'], ['/docs/quickstart', 'docs quickstart'], ['/docs/llms.txt', 'docs index']] as const) {
      const response = await get(path);
      expect([path, response.status, await response.text()]).toEqual([path, 200, body]);
    }
    const missing = await get('/docs/no-such-page');
    expect([missing.status, await missing.text()]).toEqual([404, 'docs not found']);
  });

  it('allows inline styles on the docs only, and inline scripts nowhere', async () => {
    const docs = (await get('/docs/quickstart')).headers.get('content-security-policy') ?? '';
    expect(docs).toContain("style-src 'self' 'unsafe-inline'");
    expect(docs).toContain("script-src 'self';");
    expect((await get('/keys')).headers.get('content-security-policy')).toContain("style-src 'self';");
  });
});
