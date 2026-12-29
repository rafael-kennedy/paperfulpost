import type { accountExportsTable } from '@/account-close/account-close-schema';
import type { Rng } from '@/seed/create-rng';
import { generateTypedID } from '@/seed/generate-random-text';
import { daysAfterSeed } from '@/seed/seed-instant';

export type AccountExportRow = typeof accountExportsTable.$inferInsert & { readonly id: string };

const DAY_MS = 24 * 60 * 60 * 1000;

// A finished test-mode export, still downloadable unless overridden.
export function generateAccountExport(overrides: Partial<AccountExportRow> & { readonly accountID: string }, rng: Rng): AccountExportRow {
  const id = generateTypedID(rng, 'exp');
  const createdAt = daysAfterSeed(-rng.integer(0, 3));
  const mode = overrides.mode ?? 'test';
  return {
    id,
    mode,
    status: 'ready',
    objectKey: `exports/${overrides.accountID}/${mode}/${id}.ndjson`,
    sizeBytes: rng.integer(200, 5_000_000),
    createdAt,
    completedAt: new Date(createdAt.getTime() + rng.integer(1, 120) * 1000),
    deleteDue: new Date(createdAt.getTime() + DAY_MS),
    deletedAt: null,
    ...overrides,
  };
}

// An export whose retry also failed: no object to serve.
export function generateFailedAccountExport(overrides: Partial<AccountExportRow> & { readonly accountID: string }, rng: Rng): AccountExportRow {
  return generateAccountExport({ status: 'failed', sizeBytes: null, ...overrides }, rng);
}
