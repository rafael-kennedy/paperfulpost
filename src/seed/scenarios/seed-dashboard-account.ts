// What the dashboard shows for a seeded account: its one user signed in,
// the current legal documents accepted, a paid test top-up and the ledger
// its requests' charges imply. Ledger entries go through ledger_append, so
// the cached balance agrees with them.
import { accountSessionsTable, accountUsersTable } from '@/auth/auth-schema';
import { generateAccountSession } from '@/auth/generate-account-session';
import { generateAccountUser } from '@/auth/generate-account-user';
import { legalAcceptancesTable } from '@/legal/legal-schema';
import { generateLegalAcceptance } from '@/legal/generate-legal-acceptance';
import { topUpsTable } from '@/payments/payments-schema';
import { generateTopUp } from '@/payments/generate-top-up';
import { insertGeneratedRow } from '@/seed/insert-generated-row';
import type { ScenarioContext, SeededAccount, SeededRequest } from '@/seed/scenarios/scenario-builders';
import { seedCurrentLegalDocuments } from '@/seed/scenarios/seed-live-readiness';

export const SEEDED_TOP_UP_CENTS = 10_000;

export type SeededDashboard = { readonly userID: string; readonly email: string; readonly topUpID: string };

// One ledger line per charge line state, as the create and the shared
// transition write them: the charge at create, then a settle or a refund.
async function seedRequestLedger(context: ScenarioContext, account: SeededAccount, request: SeededRequest): Promise<void> {
  const lines = await context.sql<{ cents: number; state: string }>('select cents, state from request_charges where request_id = $1', [request.requestID]);
  const append = async (kind: string, cents: number) => context.sql(
    `select ledger_append($1, $2, $3, $4, $5, null, null, null)`, [account.accountID, request.mode, kind, cents, request.requestID]);
  await append('charge', -lines.reduce((sum, line) => sum + line.cents, 0));
  for (const line of lines) {
    if (line.state === 'settled') await append('settle', line.cents);
    if (line.state === 'refunded') await append('refund', line.cents);
  }
}

export async function seedDashboardAccount(
  context: ScenarioContext,
  account: SeededAccount,
  requests: readonly SeededRequest[],
): Promise<SeededDashboard> {
  const user = generateAccountUser({ accountID: account.accountID, email: 'developer@example.com', createdAt: context.now, emailVerifiedAt: context.now }, context.rng);
  await insertGeneratedRow(context.sql, accountUsersTable, user);
  await insertGeneratedRow(context.sql, accountSessionsTable, generateAccountSession({ accountID: account.accountID, userID: user.id, createdAt: context.now }, context.rng));
  for (const documentID of await seedCurrentLegalDocuments(context)) {
    await insertGeneratedRow(context.sql, legalAcceptancesTable, generateLegalAcceptance({ accountID: account.accountID, userID: user.id, documentID, acceptedAt: context.now }, context.rng));
  }
  const topUp = generateTopUp({ accountID: account.accountID, mode: 'test', amountCents: SEEDED_TOP_UP_CENTS, createdAt: context.now, paidAt: context.now }, context.rng);
  await insertGeneratedRow(context.sql, topUpsTable, topUp);
  await context.sql(`select ledger_append($1, 'test', 'top_up', $2, null, $3, $4, null)`,
    [account.accountID, SEEDED_TOP_UP_CENTS, topUp.id, topUp.checkoutSessionID]);
  for (const request of requests) await seedRequestLedger(context, account, request);
  return { userID: user.id, email: user.email, topUpID: topUp.id };
}
