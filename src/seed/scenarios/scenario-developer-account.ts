// The one seed scenario: a developer's account, ready for the local stack
// and the end-to-end prototype loop.
import {
  seedAccount, seedAPIKey, seedEmbedOrigin, seedPriceList, seedRequest, seedWebhookEndpoint,
  type ScenarioContext, type SeededAccount, type SeededKey, type SeededRequest,
} from '@/seed/scenarios/scenario-builders';
import { seedDashboardAccount, type SeededDashboard } from '@/seed/scenarios/seed-dashboard-account';
import { seedLiveReadiness } from '@/seed/scenarios/seed-live-readiness';
import { seedLocalStaff } from '@/seed/scenarios/seed-local-staff';

export const LOCAL_EMBED_ORIGIN = 'http://localhost:5173';

export type DeveloperAccount = SeededAccount & {
  readonly endpoint: { readonly endpointID: string; readonly secret: string };
  readonly requests: readonly SeededRequest[];
  readonly dashboard: SeededDashboard;
  readonly staff: { readonly staffID: string };
  readonly liveKey: SeededKey;
};

// The test price list, an account with a support contact and a test key,
// one webhook endpoint, the Vite dev server as its embed origin, three
// requests (waiting on the signer, received, and completed), and the
// dashboard's side: a signed-in user who accepted the placeholder legal
// documents, a paid test top-up and the ledger of those requests; the
// local staff member with every role, for the staff console; and, since
// the intake takes only live pages, a live key and live readiness (a paid
// live top-up). A live embed origin must be https, so the local embedder
// is a test-mode origin only.
export async function scenarioDeveloperAccount(context: ScenarioContext): Promise<DeveloperAccount> {
  await seedPriceList(context);
  const account = await seedAccount(context, { supportContact: 'mailto:support@example.com' });
  await seedEmbedOrigin(context, { accountID: account.accountID, mode: 'test', origin: LOCAL_EMBED_ORIGIN });
  const endpoint = await seedWebhookEndpoint(context, { accountID: account.accountID, mode: 'test' });
  const requests = [
    await seedRequest(context, account, { status: 'awaiting_signer', overrides: { statusDetail: 'delivered' } }),
    await seedRequest(context, account, { status: 'processing', overrides: { statusDetail: 'received' } }),
    await seedRequest(context, account, { status: 'completed', overrides: { outcome: 'signed' } }),
  ];
  const dashboard = await seedDashboardAccount(context, account, requests);
  const staff = await seedLocalStaff(context);
  const liveKey = await seedAPIKey(context, account, 'live');
  await seedLiveReadiness(context, { accountID: account.accountID, userID: dashboard.userID });
  return { ...account, endpoint, requests, dashboard, staff, liveKey };
}
