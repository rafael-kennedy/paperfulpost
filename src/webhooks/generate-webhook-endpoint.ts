import type { webhookEndpointsTable } from '@/webhooks/webhooks-schema';
import type { Rng } from '@/seed/create-rng';
import { generateOpaqueText, generateTypedID } from '@/seed/generate-random-text';
import { daysAfterSeed } from '@/seed/seed-instant';

export type WebhookEndpointRow = typeof webhookEndpointsTable.$inferInsert & { readonly id: string };

const HOSTS = ['hooks.example.com', 'api.example.org', 'example.net'];
const PATHS = ['/webhooks/paperful', '/paperful/events', '/hooks/signatures'];

export function generateWebhookEndpoint(overrides: Partial<WebhookEndpointRow> & { readonly accountID: string }, rng: Rng): WebhookEndpointRow {
  const createdAt = daysAfterSeed(-rng.integer(0, 100));
  return {
    id: generateTypedID(rng, 'we'),
    mode: 'test',
    url: `https://${rng.pick(HOSTS)}${rng.pick(PATHS)}`,
    secretWrapped: generateOpaqueText(rng, 100),
    secretKeyVersion: 1,
    payloadStyle: rng.chance(0.8) ? 'rich' : 'doorbell',
    enabledEvents: rng.chance(0.7) ? ['*'] : ['signature_request.completed'],
    staticIP: false,
    dataKeyWrapped: null,
    keyVersion: null,
    metadataSealed: null,
    createdAt,
    updatedAt: createdAt,
    deletedAt: null,
    ...overrides,
  };
}
