// The developer docs at /docs: the vitepress site pnpm docs:build writes
// into the assets (dist/docs/). The assets binding serves exact file names
// only, so the site's clean URLs are mapped to their files here. Mounted
// before the API's security headers, with its own, which allow the inline
// styles of highlighted code.
import { Hono } from 'hono';
import type { APIContext, APIHonoEnv } from '@/api-kit/api-context';
import { createAppError } from '@/errors/app-error';
import { securityHeaders } from '@/http/http-contract';

function readDocsFile(path: string): string {
  if (path.endsWith('/')) return `${path}index.html`;
  return path.slice(path.lastIndexOf('/') + 1).includes('.') ? path : `${path}.html`;
}

async function fetchDocsFile(c: APIContext, file: string): Promise<Response> {
  return c.var.deps.assets(new Request(new URL(file, c.req.url), c.req.raw));
}

export function createDocsRoutes() {
  const app = new Hono<APIHonoEnv>();
  const headers = securityHeaders({ inlineStyles: true });
  app.get('/docs', headers, (c) => c.redirect('/docs/', 301));
  app.get('/docs/*', headers, async (c) => {
    const asset = await fetchDocsFile(c, readDocsFile(c.req.path));
    if (asset.status !== 404) return new Response(asset.body, { status: asset.status, headers: new Headers(asset.headers) });
    const missing = await fetchDocsFile(c, '/docs/404.html');
    if (!missing.ok) throw createAppError('ERR_ROUTE_NOT_FOUND');
    return new Response(missing.body, { status: 404, headers: new Headers(missing.headers) });
  });
  return app;
}
