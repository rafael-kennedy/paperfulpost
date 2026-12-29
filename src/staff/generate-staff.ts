import type { staffTable } from '@/staff/staff-schema';
import type { Rng } from '@/seed/create-rng';
import { generateTypedID } from '@/seed/generate-random-text';
import { daysAfterSeed } from '@/seed/seed-instant';

export type StaffRow = typeof staffTable.$inferInsert & { readonly id: string };

const LOCAL_PARTS = ['intake', 'mailroom.lead', 'verifier+desk2', 'sean-o.neill', 'zoe_custody', 'night.shift'];
const DOMAINS = ['example.com', 'example.org', 'staff.example.net'];

// A granted staff member who has not signed in yet: an email and no
// Access subject.
export function generateStaff(overrides: Partial<StaffRow>, rng: Rng): StaffRow {
  return {
    id: generateTypedID(rng, 'stf'),
    email: `${rng.pick(LOCAL_PARTS)}${String(rng.integer(1, 99999))}@${rng.pick(DOMAINS)}`,
    accessSubject: null,
    lastSignInIat: null,
    createdAt: daysAfterSeed(-rng.integer(1, 300)),
    disabledAt: null,
    ...overrides,
  };
}

// Signed in at least once: the Access subject (a UUID, as Access issues
// them) is bound and a login recorded.
export function generateSignedInStaff(overrides: Partial<StaffRow>, rng: Rng): StaffRow {
  return generateStaff({
    accessSubject: rng.uuid(),
    lastSignInIat: Math.floor(daysAfterSeed(-rng.integer(0, 30)).getTime() / 1000),
    ...overrides,
  }, rng);
}

export function generateDisabledStaff(overrides: Partial<StaffRow>, rng: Rng): StaffRow {
  return generateSignedInStaff({ disabledAt: daysAfterSeed(-rng.integer(0, 10)), ...overrides }, rng);
}
