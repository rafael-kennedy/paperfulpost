import type { topUpsTable } from '@/payments/payments-schema';
import type { Rng } from '@/seed/create-rng';
import { generateOpaqueText, generateTypedID } from '@/seed/generate-random-text';
import { daysAfterSeed } from '@/seed/seed-instant';

export type TopUpRow = typeof topUpsTable.$inferInsert & { readonly id: string };

// A paid test-mode top-up of one of the offered amounts, with
// Stripe-shaped session and payment intent IDs.
export function generateTopUp(overrides: Partial<TopUpRow> & { readonly accountID: string }, rng: Rng): TopUpRow {
  const createdAt = daysAfterSeed(-rng.integer(1, 200));
  return {
    id: generateTypedID(rng, 'tu'),
    mode: 'test',
    amountCents: rng.pick([2500, 10000, 50000, rng.integer(25, 2000) * 100]),
    checkoutSessionID: `cs_test_${generateOpaqueText(rng, 40)}`,
    paymentIntentID: `pi_${generateOpaqueText(rng, 24)}`,
    status: 'paid',
    disputeStatus: null,
    refundedCents: 0,
    closeRefundCents: null,
    closeFeeCents: null,
    createdAt,
    paidAt: new Date(createdAt.getTime() + rng.integer(30, 600) * 1000),
    ...overrides,
  };
}

// Checkout opened and not yet paid (or abandoned): no payment intent yet.
export function generatePendingTopUp(overrides: Partial<TopUpRow> & { readonly accountID: string }, rng: Rng): TopUpRow {
  return generateTopUp({ status: 'pending', paymentIntentID: null, paidAt: null, ...overrides }, rng);
}
