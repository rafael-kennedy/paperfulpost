import type { spendCountersTable } from '@/billing/billing-schema';
import type { Rng } from '@/seed/create-rng';

export type SpendCounterRow = typeof spendCountersTable.$inferInsert;

// A counter for the seed instant's UTC month, global ('*') or one
// account's share, part used. generateAuthFailureCounter is an account
// user's hourly failure count.
export function generateSpendCounter(overrides: Partial<SpendCounterRow>, rng: Rng): SpendCounterRow {
  const global = overrides.accountID === undefined || overrides.accountID === '*';
  return {
    counter: rng.pick(['letter', 'verification'] as const),
    accountID: '*',
    periodStart: new Date('2026-01-01T00:00:00Z'),
    used: global ? rng.integer(0, 450) : rng.integer(0, 100),
    ...overrides,
  };
}

export function generateAuthFailureCounter(overrides: Partial<SpendCounterRow> & { readonly accountID: string }, rng: Rng): SpendCounterRow {
  return {
    counter: rng.pick(['password_failure', 'second_factor_failure', 'reset_email'] as const),
    periodStart: new Date('2026-01-05T15:00:00Z'),
    used: rng.integer(1, 20),
    ...overrides,
  };
}
