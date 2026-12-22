// The staff console's shell: who is signed in and which roles they hold.
// The work screens hang off it once that is known. Every word is a placeholder copy key.
import { useEffect, useState, type ReactNode } from 'react';
import { readCopy, type CopyKey } from '@/copy/copy-shared';
import { fetchStaffMember, type StaffMemberCall } from '@/staff/staff-api-client';
import type { StaffMember, StaffRole } from '@/staff/staff-shared';
import { Notice } from '@/ui/notice';

function readRoleCopyKey(role: StaffRole): CopyKey {
  switch (role) {
    case 'receiver': return 'COPY_STAFF_ROLE_RECEIVER';
    case 'verifier': return 'COPY_STAFF_ROLE_VERIFIER';
    case 'attester': return 'COPY_STAFF_ROLE_ATTESTER';
    case 'custodian': return 'COPY_STAFF_ROLE_CUSTODIAN';
    case 'admin': return 'COPY_STAFF_ROLE_ADMIN';
  }
}

function SignedInStaff({ call }: { call: StaffMemberCall | null }) {
  if (call === null) return <p className="text-ink-soft">{readCopy('COPY_STAFF_LOADING')}</p>;
  if (call.kind === 'error') return <Notice tone="danger" title={readCopy('COPY_STAFF_ERROR', { code: call.code })} />;
  const roles = call.staff.roles.map((role) => readCopy(readRoleCopyKey(role)));
  return (
    <div className="grid gap-1">
      <p>{readCopy('COPY_STAFF_SIGNED_IN_AS', { email: call.staff.email })}</p>
      <p className="text-ink-soft">{readCopy('COPY_STAFF_ID', { id: call.staff.staff_id })}</p>
      <p className="text-ink-soft">{roles.length === 0 ? readCopy('COPY_STAFF_NO_ROLES') : readCopy('COPY_STAFF_ROLES', { roles: roles.join(', ') })}</p>
    </div>
  );
}

export function StaffConsole({ children }: { readonly children: (staff: StaffMember) => ReactNode }) {
  const [call, setCall] = useState<StaffMemberCall | null>(null);
  useEffect(() => {
    void fetchStaffMember().then(setCall);
  }, []);
  return (
    <main className="mx-auto grid max-w-3xl gap-6 p-6 font-serif text-ink">
      <h1 className="font-display text-2xl">{readCopy('COPY_STAFF_TITLE')}</h1>
      <SignedInStaff call={call} />
      {call?.kind === 'ok' ? children(call.staff) : null}
    </main>
  );
}
