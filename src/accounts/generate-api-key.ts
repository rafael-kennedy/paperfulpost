import type { apiKeysTable } from '@/accounts/accounts-schema';
import type { Rng } from '@/seed/create-rng';
import { generateOpaqueText, generateTypedID } from '@/seed/generate-random-text';
import { daysAfterSeed } from '@/seed/seed-instant';

export type APIKeyRow = typeof apiKeysTable.$inferInsert & { readonly id: string };

const KEY_NAMES = ['Default', 'Staging server', 'CI', 'Local laptop', 'Zapier test'];

// A test key. key_hmac is opaque; scenarios that call the API with the key
// store HMAC(API_KEY_PEPPER, raw key) instead.
export function generateAPIKey(overrides: Partial<APIKeyRow> & { readonly accountID: string }, rng: Rng): APIKeyRow {
  return {
    id: generateTypedID(rng, 'key'),
    mode: 'test',
    name: rng.pick(KEY_NAMES),
    keyHMAC: generateOpaqueText(rng),
    keyHint: generateOpaqueText(rng, 4),
    createdAt: daysAfterSeed(-rng.integer(0, 200)),
    revokedAt: null,
    ...overrides,
  };
}

export function generateRevokedAPIKey(overrides: Partial<APIKeyRow> & { readonly accountID: string }, rng: Rng): APIKeyRow {
  return generateAPIKey({ revokedAt: daysAfterSeed(-rng.integer(0, 30)), ...overrides }, rng);
}
