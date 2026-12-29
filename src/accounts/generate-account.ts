import type { accountsTable } from '@/accounts/accounts-schema';
import type { Rng } from '@/seed/create-rng';
import { generateOpaqueText, generateTypedID } from '@/seed/generate-random-text';
import { daysAfterSeed } from '@/seed/seed-instant';

export type AccountRow = typeof accountsTable.$inferInsert & { readonly id: string };

// Plainly invented names that resemble no real company,
// still with an ampersand, a hyphen, diacritics and an apostrophe.
const BUSINESS_WORDS = ['Example Holdings', 'Sample & Specimen', 'Placeholder-Okonkwo', 'Ëxample Ünterwäld', "Testcase O'Mara", 'Mockingdale Example', 'Demo Quillonby', 'Fictional Brightmere'];
const USE_CASES = ['Offer letters for placed candidates', 'Lease renewals for residents without email', 'Loan disclosures that need wet signatures', 'Consent forms for clinic patients'];
const BUSINESS_KINDS = ['Test Co', 'Staffing Test Co', 'Lettings Test Co', 'Legal Test Co', 'Lending Test Co', 'Clinic Test Co'];

// An open account, with a business profile at a realistic rate. index_key_wrapped is an opaque stand-in; scenarios that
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
    website: rng.chance(0.6) ? `https://www${String(rng.integer(1, 999))}.example.com` : null,
    useCase: rng.chance(0.6) ? rng.pick(USE_CASES) : null,
    lowBalanceCents: rng.chance(0.5) ? rng.integer(5, 100) * 100 : null,
    createdAt: daysAfterSeed(-rng.integer(1, 400)),
    closeState: null,
    closingAt: null,
    closedAt: null,
    ...overrides,
  };
}

// Closed: keys and sessions were revoked at closing_at, and the balance was
// refunded by closed_at.
export function generateClosedAccount(overrides: Partial<AccountRow>, rng: Rng): AccountRow {
  const closingAt = daysAfterSeed(-rng.integer(1, 60));
  return generateAccount({ closeState: 'closed', closingAt, closedAt: new Date(closingAt.getTime() + rng.integer(1, 600) * 1000), ...overrides }, rng);
}
