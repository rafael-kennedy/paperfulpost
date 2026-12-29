// The dashboard API: what the dashboard page calls, as the signed-in
// account user, at /dashboard/api/{test|live}/... on the app origin. The
// mode is the path's; the database grants it only if the session may use
// it. Under /v1 it serves the public API's own routes and operations
// unchanged, so the dashboard reaches exactly what a key reaches; beside
// them sit the dashboard-only routes (keys, key approvals, secret rotation, deliveries,
// the returned scan's link, the business profile, embed origins and the low balance threshold, legal acceptance, the go-live checklist, the
// ledger download, top-ups, account export and account close).
//
// The order of checks, shared by every route: the mode, the CSRF Origin
// check (the session is a cookie), a rate limit by connection, the
// session, then a rate limit by session. No response is cached.
import { Hono, type MiddlewareHandler } from 'hono';
import { MODES, type Mode } from '@/accounts/accounts-shared';
import { createAccountCloseRoutes } from '@/account-close/account-close-routes';
import { createAccountExportRoutes, type RequestPageReader } from '@/account-close/account-export-routes';
import { createAccountProfileRoutes } from '@/accounts/account-profile-routes';
import { createAccountSettingsRoutes } from '@/accounts/account-settings-routes';
import { createAPIKeysRoutes } from '@/accounts/api-keys-routes';
import { createKeyApprovalRoutes } from '@/accounts/key-approval-routes';
import { createBillingRoutes } from '@/billing/billing-routes';
import { createLedgerRoutes } from '@/billing/ledger-routes';
import { createAppError } from '@/errors/app-error';
import { createEventsRoutes } from '@/events/events-routes';
import { createFilesRoutes } from '@/files/files-routes';
import { checkCSRF, readSessionToken } from '@/http/http-contract';
import { createLegalRoutes } from '@/legal/legal-routes';
import { createOriginalReleaseRoutes } from '@/requests/original-release-routes';
import { createTopUpRoutes } from '@/payments/top-up-routes';
import { enforceRateLimit, RATE_LIMIT_RULES } from '@/rate-limits/rate-limits-contract';
import { createRequestLogsRoutes } from '@/request-logs/request-logs-routes';
import { createRequestsRoutes } from '@/requests/requests-routes';
import { createScanLinkRoutes } from '@/requests/scan-link-routes';
import { listSignatureRequests } from '@/requests/read-signature-requests';
import { createCustodyRoutes } from '@/receipts/receipts-routes';
import { createWebhookDashboardRoutes } from '@/webhooks/webhook-dashboard-routes';
import { createWebhookEndpointsRoutes } from '@/webhooks/webhook-endpoints-routes';
import type { APIHonoEnv } from '@/api-kit/api-context';
import { authenticateSession } from '@/api-kit/authenticate-session';

function parseMode(raw: string | undefined): Mode {
  const mode = MODES.find((candidate) => candidate === raw);
  if (mode === undefined) throw createAppError('ERR_ROUTE_NOT_FOUND');
  return mode;
}

function authenticateDashboard(): MiddlewareHandler<APIHonoEnv> {
  return async (c, next) => {
    const deps = c.var.deps;
    const mode = parseMode(c.req.param('mode'));
    checkCSRF(c.req.raw, deps.origins.app);
    await enforceRateLimit(deps.rateLimiter, RATE_LIMIT_RULES.RL_API_CONNECTION, c.req.header('cf-connecting-ip') ?? 'unknown');
    const session = await authenticateSession(deps, { token: readSessionToken(c, deps.appEnv), mode });
    c.set('principal', session);
    await enforceRateLimit(deps.rateLimiter, RATE_LIMIT_RULES.RL_DASHBOARD_SESSION, session.sessionID);
    await next();
    c.header('Cache-Control', 'no-store');
  };
}

// The account export's requests: the public list's own pages.
const readExportRequestPage: RequestPageReader = async (scope, page) => {
  const listed = await listSignatureRequests(scope, { page: { limit: page.limit, starting_after: page.startingAfter }, filters: {}, metadata: {} });
  return { data: listed.data, hasMore: listed.has_more };
};

// Mounted by the API app at /dashboard/api. A plain Hono app, so none of
// these routes enter the public OpenAPI document.
export function createDashboardAPIApp() {
  const app = new Hono<APIHonoEnv>();
  app.use('/:mode/*', authenticateDashboard());
  app.route('/:mode', createRequestsRoutes());
  app.route('/:mode', createCustodyRoutes());
  app.route('/:mode', createScanLinkRoutes());
  app.route('/:mode', createFilesRoutes());
  app.route('/:mode', createWebhookEndpointsRoutes());
  app.route('/:mode', createEventsRoutes());
  app.route('/:mode', createBillingRoutes());
  app.route('/:mode', createRequestLogsRoutes());
  app.route('/:mode', createAPIKeysRoutes());
  app.route('/:mode', createKeyApprovalRoutes());
  app.route('/:mode', createWebhookDashboardRoutes());
  app.route('/:mode', createAccountProfileRoutes());
  app.route('/:mode', createAccountSettingsRoutes());
  app.route('/:mode', createLegalRoutes());
  app.route('/:mode', createLedgerRoutes());
  app.route('/:mode', createTopUpRoutes());
  app.route('/:mode', createOriginalReleaseRoutes());
  app.route('/:mode', createAccountExportRoutes(readExportRequestPage));
  app.route('/:mode', createAccountCloseRoutes());
  return app;
}
