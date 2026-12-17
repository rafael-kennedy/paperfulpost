import type { filesTable } from '@/files/files-schema';
import type { Rng } from '@/seed/create-rng';
import { generateHex, generateOpaqueText, generateTypedID } from '@/seed/generate-random-text';
import { daysAfterSeed } from '@/seed/seed-instant';

export type FileRow = typeof filesTable.$inferInsert & { readonly id: string };

// Plan 0002, Revision: streaming upload and incremental stamping. A file
// with a skeleton may be up to 100 MB; one without took the full rewrite,
// which takes at most 15 MB.
const MAX_INCREMENTAL_BYTES = 100 * 1024 * 1024;
const MAX_REWRITE_BYTES = 15 * 1024 * 1024;

export function generateFile(overrides: Partial<FileRow> & { readonly accountID: string }, rng: Rng): FileRow {
  const id = overrides.id ?? generateTypedID(rng, 'file');
  const pageCount = rng.integer(1, 30);
  const purpose = overrides.purpose ?? (rng.chance(0.85) ? 'document' : 'scan');
  // About half of uploaded documents can be stamped incrementally.
  const incremental = purpose === 'document' && rng.chance(0.5);
  return {
    id,
    mode: 'test',
    purpose,
    objectKey: `files/${id}`,
    skeletonObjectKey: incremental ? `files/${id}/skeleton` : null,
    sha256: generateHex(rng, 64),
    pageCount,
    byteSize: Math.min(incremental ? MAX_INCREMENTAL_BYTES : MAX_REWRITE_BYTES, pageCount * rng.integer(20_000, incremental ? 3_000_000 : 300_000)),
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
    skeletonObjectKey: file.skeletonObjectKey === null || rng.chance(0.9) ? null : file.skeletonObjectKey,
    deletedAt: daysAfterSeed(0),
    ...overrides,
  };
}
