// The local staff member the staff Worker signs in as when .dev.vars sets
// DEV_STAFF_EMAIL (pnpm setup:local writes this email): granted every
// role and not yet bound, so the first local request binds it as a real
// sign-in would.
import { insertGeneratedRow } from '@/seed/insert-generated-row';
import type { ScenarioContext } from '@/seed/scenarios/scenario-builders';
import { generateStaff } from '@/staff/generate-staff';
import { generateStaffRole } from '@/staff/generate-staff-role';
import { staffRolesTable, staffTable } from '@/staff/staff-schema';
import { STAFF_ROLES } from '@/staff/staff-shared';

export const LOCAL_STAFF_EMAIL = 'staff.dev@example.com';

export async function seedLocalStaff(context: ScenarioContext): Promise<{ readonly staffID: string }> {
  const staff = generateStaff({ email: LOCAL_STAFF_EMAIL, createdAt: context.now }, context.rng);
  await insertGeneratedRow(context.sql, staffTable, staff);
  for (const role of STAFF_ROLES) await insertGeneratedRow(context.sql, staffRolesTable, generateStaffRole({ staffID: staff.id, role, grantedAt: context.now }, context.rng));
  return { staffID: staff.id };
}
