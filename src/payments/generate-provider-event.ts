import type { providerEventsTable } from '@/payments/payments-schema';
import type { Rng } from '@/seed/create-rng';
import { generateOpaqueText } from '@/seed/generate-random-text';
import { daysAfterSeed } from '@/seed/seed-instant';

export type ProviderEventRow = typeof providerEventsTable.$inferInsert;

const STRIPE_TYPES = ['checkout.session.completed', 'checkout.session.expired', 'charge.dispute.created', 'charge.refund.updated'];
const LOB_TYPES = ['letter.mailed', 'letter.in_transit', 'letter.processed_for_delivery', 'letter.returned_to_sender'];

export function generateProviderEvent(overrides: Partial<ProviderEventRow>, rng: Rng): ProviderEventRow {
  const provider = overrides.provider ?? rng.pick(['stripe', 'lob'] as const);
  return {
    provider,
    eventID: provider === 'stripe' ? `evt_${generateOpaqueText(rng, 24)}` : `evt_${generateOpaqueText(rng, 30)}`,
    type: rng.pick(provider === 'stripe' ? STRIPE_TYPES : LOB_TYPES),
    receivedAt: daysAfterSeed(-rng.integer(0, 89)),
    ...overrides,
  };
}
