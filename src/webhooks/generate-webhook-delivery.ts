import type { webhookDeliveriesTable } from '@/webhooks/webhooks-schema';
import type { Rng } from '@/seed/create-rng';
import { generateOpaqueText } from '@/seed/generate-random-text';
import { daysAfterSeed } from '@/seed/seed-instant';

export type WebhookDeliveryRow = typeof webhookDeliveriesTable.$inferInsert;

type Parents = { readonly outboxID: string; readonly endpointID: string; readonly eventID: string; readonly accountID: string };

export function generateWebhookDelivery(overrides: Partial<WebhookDeliveryRow> & Parents, rng: Rng): WebhookDeliveryRow {
  const status = rng.pick(['succeeded', 'succeeded', 'succeeded', 'pending', 'failed'] as const);
  const createdAt = daysAfterSeed(-rng.integer(0, 29));
  return {
    id: rng.uuid(),
    mode: 'test',
    status,
    attempts: status === 'failed' ? 11 : rng.integer(1, 4),
    nextAttemptAt: status === 'pending' ? new Date(createdAt.getTime() + 60_000) : null,
    // Between attempts, not in flight; a claim lasts only while one runs.
    claimedAt: null,
    lastStatusCode: status === 'succeeded' ? 200 : rng.pick([500, 502, 404, 410]),
    payloadSealed: `v1.${generateOpaqueText(rng, 400)}`,
    createdAt,
    updatedAt: createdAt,
    ...overrides,
  };
}
