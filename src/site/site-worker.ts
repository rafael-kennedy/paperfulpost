// The site Worker (plan 0003): static pages from the ASSETS binding, with
// headers, a per-connection rate limit, and the Markdown twin of a page for
// a client that asks for text/markdown (coding agents do). Runs only for
// page paths; workers/site/wrangler.jsonc sends assets straight through.
import { readBinding, readWorkerEnv, hasMethods } from '@/env/env-contract';
import { RATE_LIMIT_RULES, readRateLimitBindings } from '@/rate-limits/rate-limits-contract';
import { buildSiteHeaders } from '@/site/site-headers';

type AssetsBinding = { fetch: (request: Request) => Promise<Response> };

// q of the best match for each side; text/markdown must be named, *\/* never
// counts for it. Equal q goes to Markdown: browsers never name it, so a
// client that does is asking for it.
export function prefersMarkdown(accept: string | null): boolean {
  let markdown = 0;
  let html = 0;
  for (const part of (accept ?? '').split(',')) {
    const [type = '', ...parameters] = part.trim().toLowerCase().split(';');
    const qParameter = parameters.map((parameter) => parameter.trim()).find((parameter) => parameter.startsWith('q='));
    const q = qParameter === undefined ? 1 : Number(qParameter.slice(2));
    if (!Number.isFinite(q)) continue;
    if (type.trim() === 'text/markdown') markdown = Math.max(markdown, q);
    if (type.trim() === 'text/html' || type.trim() === 'application/xhtml+xml') html = Math.max(html, q);
  }
  return markdown > 0 && markdown >= html;
}

// The twin's path: '/' is /index.md, '/pricing/' and '/pricing' are
// /pricing.md, '/docs/' is /docs/index.md. Undefined for a path no twin
// can have: one already ending in .md, or with an encoded separator.
export function twinPathOf(pathname: string): string | undefined {
  if (pathname.endsWith('.md') || /%2f|%5c|\.\./iu.test(pathname)) return undefined;
  if (pathname === '/') return '/index.md';
  if (pathname === '/docs/') return '/docs/index.md';
  return `${pathname.replace(/\/$/u, '')}.md`;
}

function withHeaders(response: Response, pathname: string, extra: Readonly<Record<string, string>>): Response {
  const headers = new Headers(response.headers);
  for (const [name, value] of Object.entries({ ...buildSiteHeaders(pathname), ...extra })) headers.set(name, value);
  return new Response(response.body, { status: response.status, statusText: response.statusText, headers });
}

// www.paperfulpost.com is a custom domain only so it can send people to
// the one canonical host. Undefined for any other host.
export function canonicalRedirect(request: Request): Response | undefined {
  const url = new URL(request.url);
  if (!url.hostname.startsWith('www.')) return undefined;
  url.hostname = url.hostname.slice(4);
  return Response.redirect(url.toString(), 301);
}

export async function serveSite(request: Request, assets: AssetsBinding): Promise<Response> {
  const url = new URL(request.url);
  const twin = twinPathOf(url.pathname);
  if (url.pathname.endsWith('.md')) {
    const response = await assets.fetch(request);
    return withHeaders(response, url.pathname, response.ok ? { 'Content-Type': 'text/markdown; charset=utf-8' } : {});
  }
  if (twin !== undefined && prefersMarkdown(request.headers.get('accept'))) {
    const markdown = await assets.fetch(new Request(new URL(twin, url), { method: request.method }));
    if (markdown.ok) return withHeaders(markdown, url.pathname, { 'Content-Type': 'text/markdown; charset=utf-8' });
  }
  const response = await assets.fetch(request);
  const isHTML = (response.headers.get('content-type') ?? '').startsWith('text/html');
  return withHeaders(response, url.pathname, isHTML && twin !== undefined && response.ok ? { Link: `<${twin}>; rel="alternate"; type="text/markdown"` } : {});
}

export default {
  async fetch(request: Request, rawEnv: unknown): Promise<Response> {
    const env = readWorkerEnv(rawEnv);
    const limiter = readRateLimitBindings(env, ['RL_SITE_CONNECTION']);
    const connection = request.headers.get('cf-connecting-ip') ?? 'unknown';
    if (!(await limiter.check(RATE_LIMIT_RULES.RL_SITE_CONNECTION, connection))) {
      return new Response('Too many requests', { status: 429, headers: { ...buildSiteHeaders(new URL(request.url).pathname), 'Retry-After': '60' } });
    }
    return canonicalRedirect(request) ?? serveSite(request, readBinding<AssetsBinding>(env, 'ASSETS', hasMethods('fetch')));
  },
};
