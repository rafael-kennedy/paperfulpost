// An admin's staff list and role changes. Every rule (admin only, not
// one's own admin role or subject) is in the staff_* functions.
import { sql } from 'drizzle-orm';
import { z } from 'zod';
import { staffMemberRowSchema } from '@/admin/admin-shared';
import { queryRows } from '@/database/database-contract';
import { runStaffTransaction, type StaffCall } from '@/staff/staff-contract';
import type { StaffRole } from '@/staff/staff-shared';

const grantRowSchema = z.object({ staff_id: z.string(), granted: z.boolean() });
const changedRowSchema = z.object({ changed: z.boolean() });

export async function listStaffMembers(call: StaffCall): Promise<z.infer<typeof staffMemberRowSchema>[]> {
  const rows = await runStaffTransaction(call.deps, call.login, async (tx) => queryRows(tx, sql`select * from staff_list_members()`));
  return rows.map((row) => staffMemberRowSchema.parse(row));
}

export async function grantStaffRole(call: StaffCall, grant: { readonly email: string; readonly role: StaffRole }): Promise<z.infer<typeof grantRowSchema>> {
  const rows = await runStaffTransaction(call.deps, call.login, async (tx) => queryRows(tx, sql`select * from staff_grant_role(${grant.email}, ${grant.role})`));
  return grantRowSchema.parse(rows[0]);
}

export async function revokeStaffRole(call: StaffCall, revoke: { readonly staffID: string; readonly role: StaffRole }): Promise<boolean> {
  const rows = await runStaffTransaction(call.deps, call.login, async (tx) => queryRows(tx, sql`select staff_revoke_role(${revoke.staffID}, ${revoke.role}) as changed`));
  return changedRowSchema.parse(rows[0]).changed;
}

export async function clearStaffSubject(call: StaffCall, staffID: string): Promise<boolean> {
  const rows = await runStaffTransaction(call.deps, call.login, async (tx) => queryRows(tx, sql`select staff_clear_subject(${staffID}) as changed`));
  return changedRowSchema.parse(rows[0]).changed;
}
