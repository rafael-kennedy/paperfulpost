// A verified login becomes a staff member, or a refusal, on every
// request. The usual case is one function call: the subject is bound and
// the login already recorded. Otherwise the first sign-in binds the
// subject to the row granted to its email, and a login with no usable row
// (never granted, disabled, or the email's row bound to someone else) is
// audited as refused.
import { sql } from 'drizzle-orm';
import { z } from 'zod';
import { queryRows, type AppTransaction } from '@/database/database-contract';
import { logEvent, METRIC_STAFF_ADMIN_BOUND } from '@/logging/logging-contract';
import { ALERT_STAFF_ADMIN_BOUND } from '@/ops-alerts/ops-alerts-shared';
import { runStaffTransaction, type StaffDeps } from '@/staff/staff-contract';
import { staffMemberSchema, type StaffMember } from '@/staff/staff-shared';
import type { VerifiedStaffLogin } from '@/staff/verify-access-jwt';

const bindSchema = z.object({ outcome: z.enum(['already_bound', 'bound', 'bound_admin', 'refused']) });

async function recordSignIn(tx: AppTransaction, login: VerifiedStaffLogin): Promise<StaffMember | null> {
  const rows = await queryRows(tx, sql`select staff_id, email, roles from staff_record_sign_in(${login.issuedAt})`);
  return rows.length === 0 ? null : staffMemberSchema.parse(rows[0]);
}

export async function signInStaff(deps: Pick<StaffDeps, 'database' | 'clock' | 'alertOperator'>, login: VerifiedStaffLogin): Promise<StaffMember | null> {
  const answer = await runStaffTransaction(deps, login, async (tx) => {
    const signedIn = await recordSignIn(tx, login);
    if (signedIn !== null) return { member: signedIn, adminBound: false };
    const { outcome } = bindSchema.parse((await queryRows(tx, sql`select staff_bind_subject(${login.email}) as outcome`))[0]);
    const member = outcome === 'refused' ? null : await recordSignIn(tx, login);
    if (member === null) await tx.execute(sql`select staff_record_access_refused()`);
    return { member, adminBound: outcome === 'bound_admin' };
  });
  // After the commit: an admin row bound to a new subject is worth a look.
  if (answer.adminBound) {
    logEvent({ level: 'info', metric: METRIC_STAFF_ADMIN_BOUND });
    await deps.alertOperator(ALERT_STAFF_ADMIN_BOUND, answer.member === null ? {} : { staffID: answer.member.staff_id });
  }
  return answer.member;
}
