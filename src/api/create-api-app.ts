// The public API: every /v1 route, the dashboard API
// (src/dashboard-api/), the signer page and its calls (signer-routes.ts),
// and /auth/* passed to the auth Worker, with the order of
// checks that every route shares. Request-Id on every response; security
// headers; a rate limit by connection before the key is looked at, then
// the dated version, key auth by HMAC, a rate limit by key, and a request
// log row for every authenticated call.
import { API_KEY_PREFIXES } from '@/accounts/accounts-shared';
import { createKeyApprovalStartRoutes } from '@/accounts/key-approval-routes';
import { OpenAPIHono } from '@hono/zod-openapi';
import type { MiddlewareHandler } from 'hono';
import { createBillingRoutes } from '@/billing/billing-routes';
import { createPublicID } from '@/crypto/crypto-contract';
import { createAppError } from '@/errors/app-error';
import { createEventsRoutes } from '@/events/events-routes';
import { API_VERSION } from '@/events/events-shared';
import { createFilesRoutes } from '@/files/files-routes';
import { enforceRateLimit, RATE_LIMIT_RULES } from '@/rate-limits/rate-limits-contract';
import { recordRequestLog } from '@/request-logs/request-logs-contract';
import { createRequestLogsRoutes } from '@/request-logs/request-logs-routes';
import { createRequestsRoutes } from '@/requests/requests-routes';
import { createSignerRoutes } from '@/signer/signer-routes';
import { runAccountTransaction, type APIContext, type APIDeps, type APIHonoEnv, readAccountScope } from '@/api-kit/api-context';
import { authenticateAPIKey, readRawAPIKey } from '@/api-kit/authenticate-api-key';
import { securityHeaders } from '@/http/http-contract';
import { logDebugCause, logEvent } from '@/logging/logging-contract';
import { respondToAPIError } from '@/api-kit/respond-to-api-error';
import { createWebhookEndpointsRoutes } from '@/webhooks/webhook-endpoints-routes';
import { createDashboardPageRoutes } from '@/api/dashboard-page-routes';
import { createDocsRoutes } from '@/api/docs-routes';
import { createDashboardAPIApp } from '@/dashboard-api/create-dashboard-api-app';
import { createFakeCheckoutRoutes } from '@/payments/fake-checkout-routes';
import { createStripeWebhookRoutes } from '@/payments/stripe-webhook-routes';
import { createLobWebhookRoutes } from '@/mail/lob-webhook-routes';
import { createCustodyRoutes, createReceiptKeySetRoutes } from '@/receipts/receipts-routes';

function buildOpenAPIInfo() {
  return {
    openapi: '3.1.0',
    info: { title: 'paperfulpost API', version: API_VERSION, description: 'Wet-ink signatures by mail, with test mode. See docs/plans/0001-paperfulpost/api.md.' },
    servers: [{ url: 'https://api.paperfulpost.com' }],
    security: [{ apiKey: [] }],
  };
}

// One row per authenticated call. A failure to log never fails the call
// the account already got an answer to.
async function logCall(c: APIContext): Promise<void> {
  const key = c.var.principal;
  if (key?.kind !== 'key') return;
  try {
    await runAccountTransaction(readAccountScope(c), async (tx) => recordRequestLog(tx, c.var.deps.deadlines, {
      accountID: key.accountID, mode: key.mode, apiKeyID: key.keyID, method: c.req.method, url: c.req.url,
      status: c.res.status, requestRef: c.var.requestRef, at: c.var.deps.clock.now(),
    }));
  } catch (error) {
    logEvent({ level: 'error', code: 'ERR_INTERNAL', path: '/v1/request_logs' });
    logDebugCause(error);
  }
}

// The connection a request came from, for limits before any key is known.
function readConnection(c: APIContext): string {
  return c.req.header('cf-connecting-ip') ?? 'unknown';
}

const TEST_HELPERS_PREFIX = '/v1/test_helpers/';

function authenticate(): MiddlewareHandler<APIHonoEnv> {
  return async (c, next) => {
    const deps = c.var.deps;
    await enforceRateLimit(deps.rateLimiter, RATE_LIMIT_RULES.RL_API_CONNECTION, readConnection(c));
    const version = c.req.header('paperful-version');
    if (version !== undefined && version !== API_VERSION) throw createAppError('ERR_API_VERSION_INVALID');
    const rawKey = readRawAPIKey(c.req.header('authorization'));
    // Test helpers do not exist in live mode (api.md, Test mode): a live
    // key gets the 404 any missing route gets, before the live-mode refusal.
    if (c.req.path.startsWith(TEST_HELPERS_PREFIX) && rawKey.startsWith(API_KEY_PREFIXES.live)) throw createAppError('ERR_ROUTE_NOT_FOUND');
    const key = await authenticateAPIKey(deps, rawKey);
    c.set('principal', key);
    await enforceRateLimit(deps.rateLimiter, RATE_LIMIT_RULES.RL_API_KEY, key.keyID);
    try {
      await next();
    } finally {
      await logCall(c);
    }
  };
}

// The API host (api.paperfulpost.com) serves key-authenticated calls and
// the call that asks for a key, with the signed provider webhooks, the receipt key sets and the docs: no
// sign in, dashboard call, page or signer session, so a session cookie is
// never set or accepted there and stays on the app host.
const API_HOST_PATHS = ['/v1/', '/.well-known/', '/docs', '/webhooks/stripe/', '/webhooks/lob/'] as const;

function isOffAppHost(c: APIContext): boolean {
  return new URL(c.req.url).host !== new URL(c.var.deps.origins.app).host;
}

function refuseOffAppHost(): MiddlewareHandler<APIHonoEnv> {
  return async (c, next) => {
    if (isOffAppHost(c) && !API_HOST_PATHS.some((prefix) => c.req.path.startsWith(prefix))) throw createAppError('ERR_ROUTE_NOT_FOUND');
    await next();
  };
}

export function createAPIApp(options: { readonly resolveDeps: (c: APIContext) => APIDeps }) {
  const app = new OpenAPIHono<APIHonoEnv>();
  app.use(async (c, next) => {
    c.set('deps', options.resolveDeps(c));
    c.set('requestRef', createPublicID('req'));
    c.set('principal', undefined);
    await next();
    c.header('Request-Id', c.var.requestRef);
    c.header('Paperful-Version', API_VERSION);
  });
  // The auth Worker's pages and calls, answered whole by that Worker with
  // its own security headers (its pages alone allow Turnstile), so this
  // is mounted before the API's headers.
  app.all('/auth/*', async (c) => {
    if (isOffAppHost(c)) throw createAppError('ERR_ROUTE_NOT_FOUND');
    const response = await c.var.deps.auth(c.req.raw);
    return new Response(response.body, response);
  });
  app.route('/', createDocsRoutes());
  app.use(securityHeaders());
  app.use(refuseOffAppHost());
  // The one /v1 call that needs no key: it asks for one.
  app.route('/', createKeyApprovalStartRoutes());
  app.use('/v1/*', authenticate());
  // The dashboard's calls, as its signed-in session (its own shell).
  app.route('/dashboard/api', createDashboardAPIApp());
  // Stripe's and Lob's signed webhooks, and the fake Checkout page outside
  // production.
  app.route('/', createStripeWebhookRoutes());
  app.route('/', createLobWebhookRoutes());
  app.route('/', createFakeCheckoutRoutes());
  app.route('/', createReceiptKeySetRoutes());
  app.route('/', createRequestsRoutes());
  app.route('/', createCustodyRoutes());
  app.route('/', createFilesRoutes());
  app.route('/', createWebhookEndpointsRoutes());
  app.route('/', createEventsRoutes());
  app.route('/', createBillingRoutes());
  app.route('/', createRequestLogsRoutes());
  app.route('/', createSignerRoutes());
  app.route('/', createDashboardPageRoutes());
  app.openAPIRegistry.registerComponent('securitySchemes', 'apiKey', {
    type: 'http', scheme: 'bearer', description: 'A pfp_test_ key as a bearer token, or as the basic auth user name with an empty password.',
  });
  app.notFound(() => {
    throw createAppError('ERR_ROUTE_NOT_FOUND');
  });
  app.onError((error, c) => respondToAPIError(error, c));
  return app;
}

// The spec as committed in openapi.json: built from an app whose deps are
// never resolved, since no request is served.
export function renderOpenAPISpec(): string {
  const app = createAPIApp({
    resolveDeps: () => {
      throw createAppError('ERR_INTERNAL');
    },
  });
  return `${JSON.stringify(app.getOpenAPI31Document(buildOpenAPIInfo()), stripRegexFlags, 2)}\n`;
}

// zod-to-openapi writes a regex with flags as its source plus "/u"; a JSON
// Schema pattern is the source alone, and with the "/u" left on it can
// match nothing. The zod schemas keep the u flag.
function stripRegexFlags(key: string, value: unknown): unknown {
  if (key !== 'pattern' || typeof value !== 'string') return value;
  return value.replace(/(?<!\\)\/[dgimsuvy]+$/u, '');
}
