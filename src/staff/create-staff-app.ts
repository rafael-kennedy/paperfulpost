// The staff host (staff.paperfulpost.com, behind Cloudflare Access).
// Every request passes, in order: the configured host, a rate limit by
// connection, the Access JWT (403 before any database call when it fails),
// then sign-in, which binds or refuses the login in the database (403 for
// a login with no usable staff row). Only then is the console page, its
// assets or the staff API served. Every POST also passes checkCSRF with
// this host's origin. Staff functions take their roles from the database,
// never from this file. The intake's renderer and routes
// (intake-contract.ts) are mounted behind the same checks.
import { Hono, type Context } from 'hono';
import { createAppError } from '@/errors/app-error';
import { checkCSRF, respondToError, securityHeaders } from '@/http/http-contract';
import { logEvent, METRIC_STAFF_JWT_REFUSED } from '@/logging/logging-contract';
import { enforceRateLimit, RATE_LIMIT_RULES } from '@/rate-limits/rate-limits-contract';
import { createStaffAdminRoutes } from '@/admin/admin-contract';
import { createStaffIntakeRoutes } from '@/intake/intake-contract';
import { createStaffOriginalsRoutes } from '@/originals/originals-contract';
import { signInStaff } from '@/staff/sign-in-staff';
import type { StaffDeps, StaffHonoEnv } from '@/staff/staff-contract';
import { STAFF_API_PATH, type StaffMember } from '@/staff/staff-shared';
import { readDevStaffLogin, verifyAccessJWT, type VerifiedStaffLogin } from '@/staff/verify-access-jwt';

type StaffContext = Context<StaffHonoEnv>;

const ACCESS_JWT_HEADER = 'Cf-Access-Jwt-Assertion';

// The console frames the intake's sandboxed renderer and nothing else. A
// document view is a link to the files origin, which the check screens
// fetch there and hand to the renderer, and draw from its PNGs.
function buildConsolePolicy(filesOrigin: string): string {
  return [
    "default-src 'self'", "script-src 'self'", "style-src 'self'", "img-src 'self' data:", `connect-src 'self' ${new URL(filesOrigin).origin}`,
    "frame-src 'self'", "frame-ancestors 'none'", "base-uri 'none'", "form-action 'self'", "object-src 'none'",
  ].join('; ');
}

async function readLogin(c: StaffContext): Promise<VerifiedStaffLogin> {
  const { identity, clock } = c.var.deps;
  if (identity.kind === 'local_dev') return readDevStaffLogin(identity.email, clock.now());
  const check = await verifyAccessJWT(c.req.header(ACCESS_JWT_HEADER), identity, clock.now());
  if (check.ok) return check.login;
  logEvent({ level: 'info', metric: METRIC_STAFF_JWT_REFUSED, reason: check.reason });
  throw createAppError('ERR_STAFF_ACCESS_REFUSED');
}

async function serveAsset(c: StaffContext, path: string): Promise<Response> {
  const response = await c.var.deps.assets(new Request(new URL(path, c.req.url)));
  return new Response(response.body, { status: response.status, headers: response.headers });
}

export function createStaffApp(options: { readonly resolveDeps: (c: StaffContext) => StaffDeps }) {
  const app = new Hono<StaffHonoEnv>();
  app.use(async (c, next) => {
    c.set('deps', options.resolveDeps(c));
    // Only the configured host is answered, so a page on another name
    // that resolves here (DNS rebinding) gets nothing.
    if (new URL(c.req.url).host !== new URL(c.var.deps.origin).host) throw createAppError('ERR_NOT_FOUND');
    await next();
    c.header('Cache-Control', 'no-store');
    c.header('X-Robots-Tag', 'noindex');
    const policy = c.get('contentSecurityPolicy');
    if (policy !== undefined) c.header('Content-Security-Policy', policy);
  });
  app.use(securityHeaders({ noReferrer: true }));
  app.use(async (c, next) => {
    await enforceRateLimit(c.var.deps.rateLimiter, RATE_LIMIT_RULES.RL_STAFF_CONNECTION, c.req.header('cf-connecting-ip') ?? 'unknown');
    const login = await readLogin(c);
    checkCSRF(c.req.raw, c.var.deps.origin);
    const staff = await signInStaff(c.var.deps, login);
    if (staff === null) throw createAppError('ERR_STAFF_ACCESS_REFUSED');
    c.set('login', login);
    c.set('staff', staff);
    await next();
  });

  app.get('/', async (c) => {
    c.set('contentSecurityPolicy', buildConsolePolicy(c.var.deps.filesOrigin));
    return serveAsset(c, '/staff.html');
  });
  app.get('/assets/*', async (c) => serveAsset(c, c.req.path));
  app.get(`${STAFF_API_PATH}/me`, (c) => c.json(c.var.staff satisfies StaffMember));
  app.route('/', createStaffIntakeRoutes());
  app.route('/', createStaffOriginalsRoutes());
  app.route('/', createStaffAdminRoutes());

  app.notFound(() => {
    throw createAppError('ERR_NOT_FOUND');
  });
  app.onError((error, c) => respondToError(error, c));
  return app;
}
