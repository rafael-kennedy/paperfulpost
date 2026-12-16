import type { metadataIndexTable } from '@/requests/requests-schema';
import type { Rng } from '@/seed/create-rng';
import { generateOpaqueText } from '@/seed/generate-random-text';

export type MetadataIndexRow = typeof metadataIndexTable.$inferInsert;

export function generateMetadataIndexEntry(
  overrides: Partial<MetadataIndexRow> & { readonly requestID: string; readonly accountID: string },
  rng: Rng,
): MetadataIndexRow {
  return { id: rng.uuid(), mode: 'test', entryHMAC: generateOpaqueText(rng), ...overrides };
}
