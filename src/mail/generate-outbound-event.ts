import type { outboundEventsTable } from '@/mail/mail-schema';
import type { Rng } from '@/seed/create-rng';
import { generateOpaqueText } from '@/seed/generate-random-text';
import { daysAfterSeed } from '@/seed/seed-instant';

export type OutboundEventRow = typeof outboundEventsTable.$inferInsert;

const TYPES = ['letter.mailed', 'letter.in_transit', 'letter.in_local_area', 'letter.processed_for_delivery', 'letter.re-routed', 'letter.returned_to_sender'];

export function generateOutboundEvent(
  overrides: Partial<OutboundEventRow> & { readonly requestID: string; readonly accountID: string },
  rng: Rng,
): OutboundEventRow {
  return {
    lobEventID: `evt_${generateOpaqueText(rng, 30)}`,
    mode: 'test',
    type: rng.pick(TYPES),
    occurredAt: daysAfterSeed(-rng.integer(0, 20)),
    ...overrides,
  };
}
