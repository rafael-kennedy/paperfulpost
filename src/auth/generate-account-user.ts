import type { accountUsersTable } from '@/auth/auth-schema';
import type { Rng } from '@/seed/create-rng';
import { generateHex, generateOpaqueText, generateTypedID } from '@/seed/generate-random-text';
import { daysAfterSeed } from '@/seed/seed-instant';

export type AccountUserRow = typeof accountUsersTable.$inferInsert & { readonly id: string };

const LOCAL_PARTS = ['dev', 'ops', 'eng.lead', 'billing+paperful', 'ana-lucia', 'o.reilly', 'team_signatures'];
const DOMAINS = ['example.com', 'example.org', 'mail.example.net', 'staffing.test'];

// A verified user without MFA. password_hash is an opaque stand-in in the
// stored hash's shape; recovery codes exist only once MFA is on.
export function generateAccountUser(overrides: Partial<AccountUserRow> & { readonly accountID: string }, rng: Rng): AccountUserRow {
  const createdAt = daysAfterSeed(-rng.integer(1, 300));
  return {
    id: generateTypedID(rng, 'usr'),
    email: `${rng.pick(LOCAL_PARTS)}${String(rng.integer(1, 99999))}@${rng.pick(DOMAINS)}`,
    emailVerifiedAt: createdAt,
    passwordHash: `pbkdf2-sha256-peppered$600000$${generateHex(rng, 32)}$${generateOpaqueText(rng)}`,
    mfaSecretSealed: null,
    mfaKeyVersion: null,
    mfaEnabledAt: null,
    mfaLastStep: null,
    recoveryCodeHMACs: [],
    createdAt,
    ...overrides,
  };
}

export function generateAccountUserWithMFA(overrides: Partial<AccountUserRow> & { readonly accountID: string }, rng: Rng): AccountUserRow {
  return generateAccountUser({
    mfaSecretSealed: `v1.${generateOpaqueText(rng, 60)}`,
    mfaKeyVersion: 1,
    mfaEnabledAt: daysAfterSeed(-rng.integer(0, 30)),
    mfaLastStep: rng.integer(59_000_000, 59_100_000),
    recoveryCodeHMACs: Array.from({ length: 10 }, () => generateOpaqueText(rng)),
    ...overrides,
  }, rng);
}
