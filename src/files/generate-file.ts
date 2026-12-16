import type { filesTable } from '@/files/files-schema';
import type { Rng } from '@/seed/create-rng';
import { generateHex, generateOpaqueText, generateTypedID } from '@/seed/generate-random-text';
import { daysAfterSeed } from '@/seed/seed-instant';

export type FileRow = typeof filesTable.$inferInsert & { readonly id: string };

// Plan 0002 working cap: 10 MB until Rafael decides the size card.
const MAX_GENERATED_BYTES = 10 * 1024 * 1024;

export function generateFile(overrides: Partial<FileRow> & { readonly accountID: string }, rng: Rng): FileRow {
  const id = overrides.id ?? generateTypedID(rng, 'file');
  const pageCount = rng.integer(1, 30);
  return {
    id,
    mode: 'test',
    purpose: rng.chance(0.85) ? 'document' : 'scan',
    objectKey: `files/${id}`,
    sha256: generateHex(rng, 64),
    pageCount,
    byteSize: Math.min(MAX_GENERATED_BYTES, pageCount * rng.integer(20_000, 300_000)),
    dataKeyWrapped: generateOpaqueText(rng, 80),
    keyVersion: 1,
    metadataSealed: null,
    createdAt: daysAfterSeed(-rng.integer(0, 60)),
    deletedAt: null,
    ...overrides,
  };
}

// A file created with metadata (V3-6): sealed under the file's own key.
export function generateFileWithMetadata(overrides: Partial<FileRow> & { readonly accountID: string }, rng: Rng): FileRow {
  return generateFile({ metadataSealed: `v1.${generateOpaqueText(rng, 90)}`, ...overrides }, rng);
}

// After delete_data (V3-4): the data key and metadata are gone, so the
// object cannot be opened; its key stays until the object itself is
// removed, which a failed remove can leave pending.
export function generateFileWithDeletedData(overrides: Partial<FileRow> & { readonly accountID: string }, rng: Rng): FileRow {
  const file = generateFile(overrides, rng);
  return {
    ...file,
    dataKeyWrapped: null,
    metadataSealed: null,
    objectKey: rng.chance(0.9) ? null : file.objectKey,
    deletedAt: daysAfterSeed(0),
    ...overrides,
  };
}
