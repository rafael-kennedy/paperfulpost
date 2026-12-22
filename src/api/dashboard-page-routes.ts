// The dashboard page: one built document (dashboard.html in dist/) for every
// screen's path, under the API's security headers (scripts from this origin
// only, no framing). It holds no account data, so it needs no session; its
// calls do. Its scripts, styles and images are under /assets/*, which the
// signer routes serve.
import { Hono } from 'hono';
import type { APIHonoEnv } from '@/api-kit/api-context';
import { createAppError } from '@/errors/app-error';
import { DASHBOARD_PATHS } from '@/web/dashboard-paths-shared';

export function createDashboardPageRoutes() {
  const app = new Hono<APIHonoEnv>();
  const paths = Object.values(DASHBOARD_PATHS).flatMap((path) => (path === DASHBOARD_PATHS.overview ? [path] : [path, `${path}/*`]));
  app.on('GET', paths, async (c) => {
    const page = await c.var.deps.assets(new Request(new URL('/dashboard.html', c.req.url)));
    if (!page.ok) throw createAppError('ERR_INTERNAL');
    return c.body(await page.text(), 200, { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-cache' });
  });
  return app;
}
