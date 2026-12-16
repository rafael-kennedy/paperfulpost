import type { embedOriginsTable } from '@/accounts/accounts-schema';
import type { Rng } from '@/seed/create-rng';
import { daysAfterSeed } from '@/seed/seed-instant';

export type EmbedOriginRow = typeof embedOriginsTable.$inferInsert;

// Reserved names only (example.com and friends, RFC 2606).
const HOSTS = ['app.example.com', 'portal.example.org', 'sign.example.net', 'hr.example.com'];

export function generateEmbedOrigin(overrides: Partial<EmbedOriginRow> & { readonly accountID: string }, rng: Rng): EmbedOriginRow {
  const port = rng.chance(0.2) ? `:${String(rng.integer(1024, 65535))}` : '';
  return {
    id: rng.uuid(),
    mode: 'test',
    origin: `https://${String(rng.integer(1, 999))}.${rng.pick(HOSTS)}${port}`,
    createdAt: daysAfterSeed(-rng.integer(0, 100)),
    ...overrides,
  };
}
