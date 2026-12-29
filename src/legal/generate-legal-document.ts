import type { legalDocumentsTable } from '@/legal/legal-schema';
import type { Rng } from '@/seed/create-rng';
import { generateHex } from '@/seed/generate-random-text';
import { daysAfterSeed } from '@/seed/seed-instant';

export type LegalDocumentRow = typeof legalDocumentsTable.$inferInsert & { readonly id: string };

type LegalKind = 'terms' | 'dpa' | 'aup';

// A published version. PLACEHOLDER: local and test databases only;
// production rows come by migration once Rafael approves the text.
export function generateLegalDocument(overrides: Partial<LegalDocumentRow> & { readonly kind?: LegalKind }, rng: Rng): LegalDocumentRow {
  const kind = overrides.kind ?? rng.pick(['terms', 'dpa', 'aup'] as const);
  const effectiveAt = daysAfterSeed(-rng.integer(0, 400));
  const version = `${effectiveAt.toISOString().slice(0, 10).replaceAll('-', '_')}_${String(rng.integer(1, 9999))}`;
  return {
    id: `${kind}_${version}`,
    kind,
    version,
    contentSHA256: generateHex(rng, 64),
    url: `https://paperfulpost.com/legal/${kind}/${version}`,
    effectiveAt,
    ...overrides,
  };
}
