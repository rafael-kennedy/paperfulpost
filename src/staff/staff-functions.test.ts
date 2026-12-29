// Breakage alarms for staff identity in the database: binding an Access
// subject to a granted row (identity takeover), one sign-in event per
// login (missing login evidence), the refusal event, and the role check
// every staff function makes (role bypass).
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { AUDIT_STAFF_ACCESS_REFUSED, AUDIT_STAFF_SIGNED_IN, AUDIT_STAFF_SUBJECT_BOUND } from '@/audit/audit-shared';
import { createRng } from '@/seed/create-rng';
import { insertGeneratedRow } from '@/seed/insert-generated-row';
import { generateDisabledStaff, generateStaff } from '@/staff/generate-staff';
import { generateRevokedStaffRole, generateStaffRole } from '@/staff/generate-staff-role';
import { staffRolesTable, staffTable } from '@/staff/staff-schema';
import type { StaffRole } from '@/staff/staff-shared';
import { useTestApp } from '@/test-utils/setup-app';

const app = useTestApp();

const SUBJECT_A = '7c1e5b2a-0000-4000-8000-00000000000a';
const SUBJECT_B = '7c1e5b2a-0000-4000-8000-00000000000b';

async function grantStaff(email: string, roles: readonly StaffRole[], overrides: Partial<typeof staffTable.$inferInsert> = {}): Promise<string> {
  const rng = createRng(email.length);
  const staff = generateStaff({ email, ...overrides }, rng);
  await insertGeneratedRow(app.sql, staffTable, staff);
  for (const role of roles) await insertGeneratedRow(app.sql, staffRolesTable, generateStaffRole({ staffID: staff.id, role }, rng));
  return staff.id;
}

async function asStaff(subject: string, text: string, params: unknown[] = []) {
  return app.callAs({ role: 'pfp_staff', staffSubject: subject, commit: true, text, params });
}

async function listAudit(): Promise<string[]> {
  const rows = await app.sql<{ action: string; subject_type: string; subject_id: string }>('select action, subject_type, subject_id from audit_events order by at, action');
  return rows.map((row) => `${row.action} ${row.subject_type}:${row.subject_id}`);
}

describe('staff_bind_subject', () => {
  it('binds a granted email to the first subject only, and refuses a disabled row', async () => {
    const staffID = await grantStaff('desk@example.com', ['staff']);
    expect((await asStaff(SUBJECT_A, 'select staff_bind_subject($1) as outcome', ['Desk@Example.com'])).rows).toEqual([{ outcome: 'bound' }]);
    expect((await asStaff(SUBJECT_A, 'select staff_bind_subject($1) as outcome', ['desk@example.com'])).rows).toEqual([{ outcome: 'already_bound' }]);
    // Another Access identity claiming the same email does not take the row.
    expect((await asStaff(SUBJECT_B, 'select staff_bind_subject($1) as outcome', ['desk@example.com'])).rows).toEqual([{ outcome: 'refused' }]);
    expect(await app.sql('select access_subject from staff')).toEqual([{ access_subject: SUBJECT_A }]);

    await app.sql(`insert into staff (id, email, disabled_at) values ('stf_disabled0001', 'gone@example.com', now())`);
    expect((await asStaff(SUBJECT_B, 'select staff_bind_subject($1) as outcome', ['gone@example.com'])).rows).toEqual([{ outcome: 'refused' }]);
    expect(await listAudit()).toEqual([`${AUDIT_STAFF_SUBJECT_BOUND} staff:${staffID}`]);
  });

  it('says when the row it bound holds admin, so the Worker can alert', async () => {
    await grantStaff('owner@example.com', ['admin']);
    expect((await asStaff(SUBJECT_A, 'select staff_bind_subject($1) as outcome', ['owner@example.com'])).rows).toEqual([{ outcome: 'bound_admin' }]);
  });
});

describe('staff_record_sign_in', () => {
  it('answers the bound member with their roles and writes one event per Access login', async () => {
    const staffID = await grantStaff('desk@example.com', ['staff', 'admin'], { accessSubject: SUBJECT_A });
    await insertGeneratedRow(app.sql, staffRolesTable, generateRevokedStaffRole({ staffID, role: 'staff' }, createRng(3)));
    const first = await asStaff(SUBJECT_A, 'select * from staff_record_sign_in($1)', [1_767_000_000]);
    expect(first.rows).toEqual([{ staff_id: staffID, email: 'desk@example.com', roles: ['admin', 'staff'] }]);
    await asStaff(SUBJECT_A, 'select * from staff_record_sign_in($1)', [1_767_000_000]);
    await asStaff(SUBJECT_A, 'select * from staff_record_sign_in($1)', [1_766_000_000]);
    await asStaff(SUBJECT_A, 'select * from staff_record_sign_in($1)', [1_767_000_900]);
    const events = await app.sql<{ iat: number; actor: string }>(
      `select (related_ids->>'iat')::int as iat, actor_kind || ':' || actor_id as actor from audit_events where action = $1 order by at, 1`, [AUDIT_STAFF_SIGNED_IN]);
    expect(events).toEqual([{ iat: 1_767_000_000, actor: `staff:${staffID}` }, { iat: 1_767_000_900, actor: `staff:${staffID}` }]);
  });

  it('answers nothing for an unbound subject or a disabled member, and the refusal names only the subject', async () => {
    await insertGeneratedRow(app.sql, staffTable, generateDisabledStaff({ accessSubject: SUBJECT_B }, createRng(5)));
    expect((await asStaff(SUBJECT_A, 'select * from staff_record_sign_in($1)', [1_767_000_000])).rows).toEqual([]);
    expect((await asStaff(SUBJECT_B, 'select * from staff_record_sign_in($1)', [1_767_000_000])).rows).toEqual([]);
    await asStaff(SUBJECT_A, 'select staff_record_access_refused()');
    expect(await listAudit()).toEqual([`${AUDIT_STAFF_ACCESS_REFUSED} access_subject:${SUBJECT_A}`]);
  });
});

describe('app_require_staff_role', () => {
  // A staff function stands in for the console's: a definer function that
  // checks one role and answers the staff ID.
  beforeAll(async () => {
    await app.pg.exec(`create function staff_probe_role_check(p_role text) returns text language plpgsql security definer set search_path = public, pg_temp
      as $$ begin return app_require_staff_role(p_role); end $$;
      grant execute on function staff_probe_role_check(text) to pfp_staff`);
  });
  afterAll(async () => {
    await app.pg.exec('drop function staff_probe_role_check(text)');
  });

  it('passes a holder of the role and refuses one without it, a revoked grant and a disabled member', async () => {
    const staffID = await grantStaff('desk@example.com', ['staff'], { accessSubject: SUBJECT_A });
    await insertGeneratedRow(app.sql, staffRolesTable, generateRevokedStaffRole({ staffID, role: 'admin' }, createRng(7)));
    const check = async (subject: string, role: string) => asStaff(subject, 'select staff_probe_role_check($1) as staff_id', [role]);
    expect(await check(SUBJECT_A, 'staff')).toEqual({ code: null, rows: [{ staff_id: staffID }] });
    expect((await check(SUBJECT_A, 'admin')).code).toBe('ERR_STAFF_ROLE_REQUIRED');
    expect((await check(SUBJECT_B, 'staff')).code).toBe('ERR_STAFF_ROLE_REQUIRED');
    await app.sql('update staff set disabled_at = now() where id = $1', [staffID]);
    expect((await check(SUBJECT_A, 'staff')).code).toBe('ERR_STAFF_ROLE_REQUIRED');
  });

  it('takes an admin as staff, and never staff as an admin', async () => {
    const adminID = await grantStaff('owner@example.com', ['admin'], { accessSubject: SUBJECT_A });
    const staffID = await grantStaff('desk@example.com', ['staff'], { accessSubject: SUBJECT_B });
    const check = async (subject: string, role: string) => asStaff(subject, 'select staff_probe_role_check($1) as staff_id', [role]);
    expect((await check(SUBJECT_A, 'staff')).rows).toEqual([{ staff_id: adminID }]);
    expect((await check(SUBJECT_B, 'staff')).rows).toEqual([{ staff_id: staffID }]);
    expect((await check(SUBJECT_B, 'admin')).code).toBe('ERR_STAFF_ROLE_REQUIRED');
  });
});
