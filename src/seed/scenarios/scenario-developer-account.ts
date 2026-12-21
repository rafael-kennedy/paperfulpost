// The one seed scenario: a developer's test-mode
// account, ready for the local stack and the end-to-end prototype.
import {
  seedAccount, seedEmbedOrigin, seedPriceList, seedRequest, seedWebhookEndpoint,
  type ScenarioContext, type SeededAccount, type SeededRequest,
} from '@/seed/scenarios/scenario-builders';
import { seedDashboardAccount, type SeededDashboard } from '@/seed/scenarios/seed-dashboard-account';
import { seedLocalStaff } from '@/seed/scenarios/seed-local-staff';

export const LOCAL_EMBED_ORIGIN = 'http://localhost:5173';

export type DeveloperAccount = SeededAccount & {
  readonly endpoint: { readonly endpointID: string; readonly secret: string };
  readonly requests: readonly SeededRequest[];
  readonly dashboard: SeededDashboard;
  readonly staff: { readonly staffID: string };
};

// The test price list, an account with a support contact and a test key,
// one webhook endpoint, the Vite dev server as its embed origin, three
// requests (waiting on the signer, received, and completed), and the
// dashboard's side: a signed-in user who accepted the placeholder legal
// documents, a paid test top-up and the ledger of those requests; and the
// local staff member with every role, for the staff console.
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
  return { ...account, endpoint, requests, dashboard, staff };
}
