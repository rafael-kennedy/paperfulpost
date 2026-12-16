import type { Rng } from '@/seed/create-rng';
import { generateHex } from '@/seed/generate-random-text';

// custody_events rows are built only by custody_append (plan 0006: "built
// by the functions under test, not inserted raw"), so the generator makes
// that function's arguments: an event type and a body of IDs and hashes.
export type CustodyEntry = { readonly type: string; readonly body: Readonly<Record<string, unknown>> };

export function generateCustodyEntry(overrides: Partial<CustodyEntry>, rng: Rng): CustodyEntry {
  const type = rng.pick(['request.created', 'document.stamped', 'link.issued', 'status.advanced']);
  return {
    type,
    body: { document_sha256: generateHex(rng, 64), pages: rng.integer(1, 30), test_helper: rng.chance(0.5), note_code: null },
    ...overrides,
  };
}
