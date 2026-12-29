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
    previousSecretWrapped: null,
    previousKeyVersion: null,
    previousSecretExpiresAt: null,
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

// An endpoint with metadata: it has its own data key, made the first
// time it had metadata, and the metadata sealed under it.
export function generateWebhookEndpointWithMetadata(overrides: Partial<WebhookEndpointRow> & { readonly accountID: string }, rng: Rng): WebhookEndpointRow {
  return generateWebhookEndpoint({
    dataKeyWrapped: generateOpaqueText(rng, 80), keyVersion: 1, metadataSealed: `v1.${generateOpaqueText(rng, 90)}`, ...overrides,
  }, rng);
}

// Rotated within the last day: the old secret still signs until it expires.
export function generateWebhookEndpointMidRotation(overrides: Partial<WebhookEndpointRow> & { readonly accountID: string }, rng: Rng): WebhookEndpointRow {
  return generateWebhookEndpoint({
    previousSecretWrapped: generateOpaqueText(rng, 100), previousKeyVersion: 1, previousSecretExpiresAt: daysAfterSeed(1), ...overrides,
  }, rng);
}
