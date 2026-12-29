import type { legalAcceptancesTable } from '@/legal/legal-schema';
import type { Rng } from '@/seed/create-rng';
import { daysAfterSeed } from '@/seed/seed-instant';

export type LegalAcceptanceRow = typeof legalAcceptancesTable.$inferInsert;

export function generateLegalAcceptance(
  overrides: Partial<LegalAcceptanceRow> & { readonly accountID: string; readonly userID: string | null; readonly documentID: string },
  rng: Rng,
): LegalAcceptanceRow {
  return { id: rng.uuid(), acceptedAt: daysAfterSeed(-rng.integer(0, 200)), ...overrides };
}
