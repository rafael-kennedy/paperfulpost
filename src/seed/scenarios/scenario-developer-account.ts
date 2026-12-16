// The one seed scenario (plan 0002, unit 1): a developer's test-mode
// account, ready for the local stack and the end-to-end prototype.
import { priceListTable } from '@/billing/billing-schema';
import { generatePriceLine, TEST_PRICE_LINES } from '@/billing/generate-price-line';
import { insertGeneratedRow } from '@/seed/insert-generated-row';
import {
  seedAccount, seedEmbedOrigin, seedRequest, seedWebhookEndpoint,
  type ScenarioContext, type SeededAccount, type SeededRequest,
} from '@/seed/scenarios/scenario-builders';

export const LOCAL_EMBED_ORIGIN = 'http://localhost:5173';

export type DeveloperAccount = SeededAccount & {
  readonly endpoint: { readonly endpointID: string; readonly secret: string };
  readonly requests: readonly SeededRequest[];
};

// The test price list, an account with a support contact and a test key,
// one webhook endpoint, the Vite dev server as its embed origin, and three
// requests: waiting on the signer, received, and completed.
export async function scenarioDeveloperAccount(context: ScenarioContext): Promise<DeveloperAccount> {
  for (const price of TEST_PRICE_LINES) {
    await insertGeneratedRow(context.sql, priceListTable, generatePriceLine({ ...price, effectiveFrom: new Date(context.now.getTime() - 86_400_000) }, context.rng));
  }
  const account = await seedAccount(context, { supportContact: 'mailto:support@example.com' });
  await seedEmbedOrigin(context, { accountID: account.accountID, mode: 'test', origin: LOCAL_EMBED_ORIGIN });
  const endpoint = await seedWebhookEndpoint(context, { accountID: account.accountID, mode: 'test' });
  const requests = [
    await seedRequest(context, account, { status: 'awaiting_signer', overrides: { statusDetail: 'delivered' } }),
    await seedRequest(context, account, { status: 'processing', overrides: { statusDetail: 'received' } }),
    await seedRequest(context, account, { status: 'completed', overrides: { outcome: 'signed' } }),
  ];
  return { ...account, endpoint, requests };
}
