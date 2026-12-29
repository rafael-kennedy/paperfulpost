import type { accountBalancesTable } from '@/billing/billing-schema';
import type { Rng } from '@/seed/create-rng';
import { daysAfterSeed } from '@/seed/seed-instant';

export type AccountBalanceRow = typeof accountBalancesTable.$inferInsert;

// A cached balance row alone. Live balances are never negative; a test
// balance may be, because test mode never refuses a charge.
export function generateAccountBalance(overrides: Partial<AccountBalanceRow> & { readonly accountID: string }, rng: Rng): AccountBalanceRow {
  const mode = overrides.mode ?? 'test';
  return {
    mode,
    availableCents: mode === 'live' ? rng.integer(0, 2000) * 50 : rng.integer(-200, 2000) * 50,
    updatedAt: daysAfterSeed(-rng.integer(0, 30)),
    ...overrides,
  };
}
