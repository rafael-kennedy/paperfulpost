import type { pageCodesTable } from '@/requests/requests-schema';
import type { Rng } from '@/seed/create-rng';
import { generateOpaqueText } from '@/seed/generate-random-text';

export type PageCodeRow = typeof pageCodesTable.$inferInsert;

export function generatePageCode(
  overrides: Partial<PageCodeRow> & { readonly requestID: string; readonly accountID: string },
  rng: Rng,
): PageCodeRow {
  return {
    codeHMAC: generateOpaqueText(rng),
    mode: 'test',
    page: 1,
    hintHMAC: generateOpaqueText(rng),
    ...overrides,
  };
}
