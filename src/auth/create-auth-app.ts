// The auth Worker's app, reached only through the API Worker, which hands
// it every /auth/* request on the app origin. Its pages are their own
// documents (Vite's dist-auth/), so only they carry the Turnstile script
// and frame in their CSP. Every POST passes checkCSRF with the app origin,
// so another site cannot sign a browser in or out.
import { Hono } from 'hono';
import { createAppError } from '@/errors/app-error';
import { checkCSRF, respondToError, securityHeaders } from '@/http/http-contract';
import type { AuthDeps } from '@/auth/auth-context';
import { createAuthRoutes, type AuthHonoEnv } from '@/auth/auth-routes';
import { AUTH_API_PATH, AUTH_PAGE_PATH, AUTH_PAGES } from '@/auth/auth-shared';

async function serveAsset(deps: AuthDeps, url: string, path: string): Promise<Response> {
  const response = await deps.assets(new Request(new URL(path, url)));
  return new Response(response.body, { status: response.status, headers: response.headers });
}

export function createAuthApp(options: { readonly resolveDeps: (env: unknown) => AuthDeps }) {
  const app = new Hono<AuthHonoEnv>();
  app.use(async (c, next) => {
    c.set('deps', options.resolveDeps(c.env));
    await next();
    c.header('Cache-Control', 'no-store');
    c.header('X-Robots-Tag', 'noindex');
  });
  app.use(securityHeaders({ noReferrer: true, turnstile: true }));
  app.use(async (c, next) => {
    checkCSRF(c.req.raw, c.var.deps.appOrigin);
    await next();
  });

  app.route(AUTH_API_PATH, createAuthRoutes());
  // Every page is the one document; the page reads its path.
  for (const page of AUTH_PAGES) app.get(`${AUTH_PAGE_PATH}/${page}`, async (c) => serveAsset(c.var.deps, c.req.url, '/auth.html'));
  app.get(`${AUTH_PAGE_PATH}/assets/*`, async (c) => serveAsset(c.var.deps, c.req.url, c.req.path.slice(AUTH_PAGE_PATH.length)));

  app.notFound(() => {
    throw createAppError('ERR_ROUTE_NOT_FOUND');
  });
  app.onError((error, c) => respondToError(error, c));
  return app;
}
