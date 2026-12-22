// Staff members and their roles: grant by email, revoke one role, and
// clear a sign-in binding when a member's GitHub account changes. The
// database refuses an admin's own admin role and binding.
import { useState } from 'react';
import { z } from 'zod';
import { staffMemberRowSchema } from '@/admin/admin-shared';
import { readCopy } from '@/copy/copy-shared';
import { STAFF_ROLES, type StaffRole } from '@/staff/staff-shared';
import { Button } from '@/ui/button';
import { DataTable } from '@/ui/data-table';
import { Field, SelectInput, TextInput } from '@/ui/form-controls';
import { ConfirmButton } from '@/web/confirm-button';
import { staffAPI } from '@/web/staff-api';
import { StaffError } from '@/web/staff-error';
import { useStaffAction, useStaffRead } from '@/web/use-staff-action';

const listSchema = z.object({ data: z.array(staffMemberRowSchema) });
const grantedSchema = z.object({ staff_id: z.string(), granted: z.boolean() });
const revokedSchema = z.object({ revoked: z.boolean() });
const clearedSchema = z.object({ cleared: z.boolean() });

function GrantForm({ onGranted }: { readonly onGranted: () => void }) {
  const [email, setEmail] = useState('');
  const [role, setRole] = useState<StaffRole>('receiver');
  const { busy, error, run } = useStaffAction();
  const grant = async () => run(async () => staffAPI.post({ path: '/admin/staff/grant', body: { email: email.trim(), role } }, grantedSchema), onGranted);
  return (
    <div className="grid gap-2">
      <Field label={readCopy('COPY_STAFF_MEMBER_EMAIL')}>{({ id }) => <TextInput id={id} type="email" autoComplete="off" value={email} onChange={(event) => setEmail(event.target.value)} />}</Field>
      <Field label={readCopy('COPY_STAFF_ROLE')}>
        {({ id }) => (
          <SelectInput id={id} value={role} onChange={(event) => setRole(STAFF_ROLES.find((one) => one === event.target.value) ?? 'receiver')}>
            {STAFF_ROLES.map((one) => <option key={one} value={one}>{one}</option>)}
          </SelectInput>
        )}
      </Field>
      <Button size="small" busy={busy} disabled={email.trim() === ''} onClick={() => void grant()}>{readCopy('COPY_STAFF_GRANT')}</Button>
      <StaffError code={error} />
    </div>
  );
}

export function StaffRolesSection() {
  const { answer, reload } = useStaffRead('/admin/staff', listSchema);
  const { busy, error, run } = useStaffAction();
  const revoke = async (staffID: string, role: string) => run(async () => staffAPI.post({ path: '/admin/staff/revoke', body: { staff_id: staffID, role } }, revokedSchema), () => void reload());
  const clear = async (staffID: string) => run(async () => staffAPI.post({ path: '/admin/staff/clear_subject', body: { staff_id: staffID } }, clearedSchema), () => void reload());
  const rows = answer?.kind === 'ok' ? answer.value.data.map((member) => ({
    id: member.staff_id,
    cells: [
      member.staff_id, member.email ?? '',
      <span key="roles" className="flex flex-wrap gap-2">
        {member.roles.map((role) => (
          <Button key={role} tone="secondary" size="small" busy={busy} onClick={() => void revoke(member.staff_id, role)}>{readCopy('COPY_STAFF_REVOKE', { role })}</Button>
        ))}
      </span>,
      member.bound ? <ConfirmButton key="clear" label="COPY_STAFF_CLEAR_SIGN_IN" confirm="COPY_STAFF_CLEAR_CONFIRM" busy={busy} onConfirm={() => void clear(member.staff_id)} /> : null,
    ],
  })) : [];
  return (
    <section className="grid gap-3">
      <h3 className="text-lg">{readCopy('COPY_STAFF_ADMIN_ROLES')}</h3>
      <StaffError code={answer?.kind === 'error' ? answer.code : error} />
      {rows.length === 0 ? null : (
        <DataTable label={readCopy('COPY_STAFF_ADMIN_ROLES')} rows={rows}
          columns={[readCopy('COPY_STAFF_COLUMN_STAFF_ID'), readCopy('COPY_STAFF_MEMBER_EMAIL'), readCopy('COPY_STAFF_ROLE'), readCopy('COPY_STAFF_COLUMN_ACTIONS')]} />
      )}
      <GrantForm onGranted={() => void reload()} />
    </section>
  );
}
