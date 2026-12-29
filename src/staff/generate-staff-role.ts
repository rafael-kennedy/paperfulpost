import { DAY } from '@/clock/clock-contract';
import type { staffRolesTable } from '@/staff/staff-schema';
import type { Rng } from '@/seed/create-rng';
import { daysAfterSeed } from '@/seed/seed-instant';
import { STAFF_ROLES } from '@/staff/staff-shared';

export type StaffRoleRow = typeof staffRolesTable.$inferInsert;

// An active grant, from the command line (no granting staff member).
export function generateStaffRole(overrides: Partial<StaffRoleRow> & { readonly staffID: string }, rng: Rng): StaffRoleRow {
  return {
    role: rng.pick(STAFF_ROLES),
    grantedBy: null,
    grantedAt: daysAfterSeed(-rng.integer(1, 200)),
    revokedAt: null,
    ...overrides,
  };
}

export function generateRevokedStaffRole(overrides: Partial<StaffRoleRow> & { readonly staffID: string }, rng: Rng): StaffRoleRow {
  const grantedAt = daysAfterSeed(-rng.integer(30, 200));
  return generateStaffRole({ grantedAt, revokedAt: new Date(grantedAt.getTime() + rng.integer(1, 29) * DAY), ...overrides }, rng);
}
