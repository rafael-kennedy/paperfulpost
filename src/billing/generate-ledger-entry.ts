import type { ledgerEntriesTable } from '@/billing/billing-schema';
import type { Rng } from '@/seed/create-rng';
import { generateOpaqueText, generateTypedID } from '@/seed/generate-random-text';
import { daysAfterSeed } from '@/seed/seed-instant';

export type LedgerEntryRow = typeof ledgerEntriesTable.$inferInsert & { readonly id: string };

type Amount = { readonly kind: string; readonly cents: number; readonly providerObjectID: string | null; readonly reason: string | null };

// One entry with its sign and key as ledger_append writes them. With a
// request: a charge, refund or settle of a plausible request total. Without
// one: a top-up keyed by its Checkout Session, a dispute pair keyed by a
// balance transaction, or an adjustment with a reason. A row only: the
// cached balance is not moved, so tests that need both use ledger_append.
function pickAmount(rng: Rng, withRequest: boolean): Amount {
  const total = rng.integer(2, 30) * 50;
  if (withRequest) {
    const kind = rng.pick(['charge', 'charge', 'settle', 'refund'] as const);
    return { kind, cents: kind === 'charge' ? -total : total, providerObjectID: null, reason: null };
  }
  const kind = rng.pick(['top_up', 'top_up', 'top_up', 'dispute', 'dispute_fee', 'adjustment'] as const);
  switch (kind) {
    case 'top_up':
      return { kind, cents: rng.pick([2500, 10000, 50000]), providerObjectID: `cs_test_${generateOpaqueText(rng, 30)}`, reason: null };
    case 'dispute':
      return { kind, cents: -rng.pick([2500, 10000]), providerObjectID: `txn_${generateOpaqueText(rng, 24)}`, reason: null };
    case 'dispute_fee':
      return { kind, cents: -1500, providerObjectID: `txn_${generateOpaqueText(rng, 24)}`, reason: null };
    case 'adjustment':
      return { kind, cents: rng.chance(0.5) ? 500 : -500, providerObjectID: null, reason: 'goodwill_credit' };
  }
}

export function generateLedgerEntry(overrides: Partial<LedgerEntryRow> & { readonly accountID: string }, rng: Rng): LedgerEntryRow {
  const amount = pickAmount(rng, overrides.requestID !== undefined && overrides.requestID !== null);
  return {
    id: generateTypedID(rng, 'le'),
    mode: 'test',
    ...amount,
    requestID: null,
    topUpID: null,
    createdAt: daysAfterSeed(-rng.integer(0, 200)),
    ...overrides,
  };
}
