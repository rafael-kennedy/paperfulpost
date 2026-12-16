// Plan 0004 Tests (R3-3): crawler traffic is served from the edge cache,
// a query string cannot bypass it, and the no-store fallback is never kept.
import { describe, expect, it } from 'vitest';
import { serveCached, type ResponseCache } from '@/server/serve-cached';

function createMapCache(): ResponseCache & { readonly size: () => number } {
  const entries = new Map<string, Response>();
  return {
    size: () => entries.size,
    match: async (request) => Promise.resolve(entries.get(request.url)?.clone()),
    put: async (request, response) => {
      entries.set(request.url, response);
      return Promise.resolve();
    },
  };
}

describe('serveCached', () => {
  it('serves a second request from cache, whatever its query string', async () => {
    const cache = createMapCache();
    let fresh = 0;
    const fetchFresh = async () => {
      fresh += 1;
      return Promise.resolve(new Response('notice', { headers: { 'Cache-Control': 'public, max-age=300' } }));
    };
    const first = await serveCached(new Request('https://app.test/llms.txt'), cache, fetchFresh);
    await first.store;
    const second = await serveCached(new Request('https://app.test/llms.txt?bust=1'), cache, fetchFresh);
    expect(await second.response.text()).toBe('notice');
    expect(fresh).toBe(1);
  });

  it('treats a failing cache as a miss instead of failing the request', async () => {
    const broken = { match: async () => Promise.reject(new Error('cache down')), put: async () => Promise.reject(new Error('cache down')) };
    const served = await serveCached(new Request('https://app.test/robots.txt'), broken,
      async () => Promise.resolve(new Response('User-agent: *', { headers: { 'Cache-Control': 'public, max-age=300' } })));
    await served.store;
    expect(served.response.status).toBe(200);
  });

  it('never stores a no-store response', async () => {
    const cache = createMapCache();
    const served = await serveCached(new Request('https://app.test/robots.txt'), cache,
      async () => Promise.resolve(new Response('User-agent: *', { headers: { 'Cache-Control': 'no-store' } })));
    expect(served.store).toBeNull();
    expect(cache.size()).toBe(0);
  });
});
