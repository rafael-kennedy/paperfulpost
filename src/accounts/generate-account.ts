import type { accountsTable } from '@/accounts/accounts-schema';
import type { Rng } from '@/seed/create-rng';
import { generateOpaqueText, generateTypedID } from '@/seed/generate-random-text';
import { daysAfterSeed } from '@/seed/seed-instant';

export type AccountRow = typeof accountsTable.$inferInsert & { readonly id: string };

// Plainly invented names that resemble no real company (verify-13, V13-5),
// still with an ampersand, a hyphen, diacritics and an apostrophe.
const BUSINESS_WORDS = ['Example Holdings', 'Sample & Specimen', 'Placeholder-Okonkwo', 'Ëxample Ünterwäld', "Testcase O'Mara", 'Mockingdale Example', 'Demo Quillonby', 'Fictional Brightmere'];
const BUSINESS_KINDS = ['Test Co', 'Staffing Test Co', 'Lettings Test Co', 'Legal Test Co', 'Lending Test Co', 'Clinic Test Co'];

// An open account. index_key_wrapped is an opaque stand-in; scenarios that
// compute HMACs replace it with a real key from the vault.
export function generateAccount(overrides: Partial<AccountRow>, rng: Rng): AccountRow {
  return {
    id: generateTypedID(rng, 'acct'),
    name: `${rng.pick(BUSINESS_WORDS)} ${rng.pick(BUSINESS_KINDS)}`,
    indexKeyWrapped: generateOpaqueText(rng, 80),
    indexKeyVersion: 1,
    apiVersion: '2027-01-15',
    features: rng.chance(0.1) ? ['traceability'] : [],
    supportContact: rng.chance(0.7) ? `mailto:support+${String(rng.integer(1, 9999))}@example.com` : null,
    lowBalanceCents: rng.chance(0.5) ? rng.integer(5, 100) * 100 : null,
    createdAt: daysAfterSeed(-rng.integer(1, 400)),
    closedAt: null,
    frozenAt: null,
    frozenReason: null,
    ...overrides,
  };
}
