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
    stampMatrix: [1, 0, 0, 1, 0, 0],
    ...overrides,
  };
}

// A page with no free corner, drawn at 96% anchored top left on a US Letter
// page (792 points high).
export function generateShrunkPageCode(
  overrides: Partial<PageCodeRow> & { readonly requestID: string; readonly accountID: string },
  rng: Rng,
): PageCodeRow {
  return generatePageCode({ stampMatrix: [0.96, 0, 0, 0.96, 0, 31.68], ...overrides }, rng);
}
