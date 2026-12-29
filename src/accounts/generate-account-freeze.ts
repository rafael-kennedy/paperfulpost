import type { accountFreezesTable } from '@/accounts/accounts-schema';
import type { Rng } from '@/seed/create-rng';
import { generateOpaqueText } from '@/seed/generate-random-text';
import { daysAfterSeed } from '@/seed/seed-instant';

export type AccountFreezeRow = typeof accountFreezesTable.$inferInsert;

// An open freeze for a live dispute, keyed by a Stripe-shaped dispute ID.
export function generateAccountFreeze(overrides: Partial<AccountFreezeRow> & { readonly accountID: string }, rng: Rng): AccountFreezeRow {
  return {
    id: rng.uuid(),
    reason: 'dispute',
    disputeID: `dp_${generateOpaqueText(rng, 24).replaceAll(/[-_]/gu, 'x')}`,
    setAt: daysAfterSeed(-rng.integer(0, 60)),
    setBy: 'system',
    lostAt: null,
    clearedAt: null,
    ...overrides,
  };
}

// A dispute lost: the row stays open with lost_at set.
export function generateLostDisputeFreeze(overrides: Partial<AccountFreezeRow> & { readonly accountID: string }, rng: Rng): AccountFreezeRow {
  return generateAccountFreeze({ lostAt: daysAfterSeed(0), ...overrides }, rng);
}

export function generateStaffSuspensionFreeze(overrides: Partial<AccountFreezeRow> & { readonly accountID: string }, rng: Rng): AccountFreezeRow {
  return generateAccountFreeze({ reason: 'staff_suspension', disputeID: null, setBy: `staff:stf_${String(rng.integer(1000, 9999))}`, ...overrides }, rng);
}
