// An account past the go-live gate, as the database owner arranges it:
// the legal documents in effect (placeholders published if none are)
// accepted (those it has not accepted yet), the business profile filled in, and one paid live top-up
// credited through ledger_append.
import { HOUR } from '@/clock/clock-contract';
import { legalAcceptancesTable, legalDocumentsTable } from '@/legal/legal-schema';
import { generateLegalAcceptance } from '@/legal/generate-legal-acceptance';
import { generateLegalDocument } from '@/legal/generate-legal-document';
import { topUpsTable } from '@/payments/payments-schema';
import { generateTopUp } from '@/payments/generate-top-up';
import { generateOpaqueText } from '@/seed/generate-random-text';
import { insertGeneratedRow } from '@/seed/insert-generated-row';
import type { ScenarioContext } from '@/seed/scenarios/scenario-builders';

const LEGAL_KINDS = ['terms', 'dpa', 'aup'] as const;

// The current version of each kind, publishing a placeholder in effect
// from a month before now for any kind that has none.
export async function seedCurrentLegalDocuments(context: ScenarioContext): Promise<string[]> {
  const current = await context.sql<{ id: string; kind: string }>('select id, kind from auth_current_documents()');
  const ids = current.map((row) => row.id);
  for (const kind of LEGAL_KINDS.filter((candidate) => !current.some((row) => row.kind === candidate))) {
    const row = generateLegalDocument({ kind, effectiveAt: new Date(context.now.getTime() - 30 * 24 * HOUR) }, context.rng);
    await insertGeneratedRow(context.sql, legalDocumentsTable, row);
    ids.push(row.id);
  }
  return ids;
}

export async function seedLiveReadiness(
  context: ScenarioContext,
  account: { readonly accountID: string; readonly userID?: string },
  options: { readonly topUpCents?: number } = {},
): Promise<{ readonly topUpID: string }> {
  const accepted = new Set((await context.sql<{ document_id: string }>('select document_id from legal_acceptances where account_id = $1', [account.accountID]))
    .map((row) => row.document_id));
  for (const documentID of (await seedCurrentLegalDocuments(context)).filter((id) => !accepted.has(id))) {
    await insertGeneratedRow(context.sql, legalAcceptancesTable,
      generateLegalAcceptance({ accountID: account.accountID, userID: account.userID ?? null, documentID, acceptedAt: context.now }, context.rng));
  }
  await context.sql(`update accounts set name = 'Synthetic Fixture Studio LLC', website = 'https://caller-fixture.net',
    support_contact = coalesce(support_contact, 'mailto:support@example.com'), use_case = 'Lease renewals signed on paper by renters.'
    where id = $1`, [account.accountID]);
  const amountCents = options.topUpCents ?? 10_000;
  const topUp = generateTopUp({
    accountID: account.accountID, mode: 'live', amountCents, checkoutSessionID: `cs_live_${generateOpaqueText(context.rng, 40)}`,
    createdAt: context.now, paidAt: context.now,
  }, context.rng);
  await insertGeneratedRow(context.sql, topUpsTable, topUp);
  await context.sql(`select ledger_append($1, 'live', 'top_up', $2, null, $3, $4, null)`, [account.accountID, amountCents, topUp.id, topUp.checkoutSessionID]);
  return { topUpID: topUp.id };
}
