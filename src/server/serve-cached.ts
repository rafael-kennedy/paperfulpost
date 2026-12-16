// Plan 0004: the agent-notice texts are fetched mostly by crawlers, so they
// are cached at the edge to keep that traffic off the database. The key is
// origin plus path: the routes read no query, so a query string must not
// bypass the cache. Only responses marked public are stored, so the
// robots.txt fallback (no-store) is never cached.
import type { EdgeCache } from '@/env/env-contract';
import { toAppError } from '@/errors/app-error';
import { logEvent } from '@/server/log-event';

export type ResponseCache = EdgeCache;

export async function serveCached(
  request: Request,
  cache: ResponseCache,
  fetchFresh: (request: Request) => Promise<Response>,
): Promise<{ response: Response; store: Promise<void> | null }> {
  const url = new URL(request.url);
  const key = new Request(`${url.origin}${url.pathname}`, { method: 'GET' });
  // A broken cache must not turn robots.txt into a 5xx: treat it as a miss.
  const cached = await cache.match(key).catch((error: unknown) => {
    logEvent({ level: 'error', code: toAppError(error).code, path: url.pathname });
    return undefined;
  });
  if (cached !== undefined) return { response: cached, store: null };
  const response = await fetchFresh(request);
  const cacheable = response.status === 200 && (response.headers.get('Cache-Control') ?? '').startsWith('public');
  if (!cacheable) return { response, store: null };
  const store = cache.put(key, response.clone()).catch((error: unknown) => {
    logEvent({ level: 'error', code: toAppError(error).code, path: url.pathname });
  });
  return { response, store };
}
