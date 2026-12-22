// Every screen of the staff console. Hash paths, so the staff Worker serves
// the one page and no screen's path reaches it.
import { useState } from 'react';
import { HashRouter, NavLink, Route, Routes } from 'react-router';
import { AdminScreen } from '@/admin/admin-screen';
import { UnmatchedScreen } from '@/admin/unmatched-screen';
import { readCopy, type CopyKey } from '@/copy/copy-shared';
import { IntakeScreen } from '@/intake/intake-screen';
import { NewEnvelopeScreen } from '@/intake/new-envelope-screen';
import { PickupScreen } from '@/intake/pickup-screen';
import { WorkListScreen } from '@/intake/work-list-screen';
import { ReleasesScreen } from '@/originals/releases-screen';
import { ShredListScreen } from '@/originals/shred-list-screen';
import type { StaffMember, StaffRole } from '@/staff/staff-shared';

// A screen listed for some roles is left out of the others' navigation;
// the database refuses their calls either way.
const NAVIGATION: readonly { readonly path: string; readonly label: CopyKey; readonly roles?: readonly StaffRole[] }[] = [
  { path: '/', label: 'COPY_STAFF_NAV_WORK' },
  { path: '/pickup', label: 'COPY_STAFF_NAV_PICKUP' },
  { path: '/envelope', label: 'COPY_STAFF_NAV_ENVELOPE' },
  { path: '/shred', label: 'COPY_STAFF_NAV_SHRED', roles: ['custodian'] },
  { path: '/releases', label: 'COPY_STAFF_NAV_RELEASES', roles: ['custodian', 'admin'] },
  { path: '/unmatched', label: 'COPY_STAFF_NAV_UNMATCHED', roles: ['admin'] },
  { path: '/admin', label: 'COPY_STAFF_NAV_ADMIN', roles: ['admin'] },
];

export function StaffRoutes({ staff }: { readonly staff: StaffMember }) {
  const [pickupID, setPickupID] = useState('');
  return (
    <HashRouter>
      <nav className="flex flex-wrap gap-4">
        {NAVIGATION.filter(({ roles }) => roles === undefined || roles.some((role) => staff.roles.includes(role))).map(({ path, label }) => <NavLink key={path} to={path} end className={({ isActive }) => (isActive ? 'underline font-semibold' : 'underline')}>{readCopy(label)}</NavLink>)}
      </nav>
      <Routes>
        <Route path="/" element={<WorkListScreen roles={staff.roles} />} />
        <Route path="/pickup" element={<PickupScreen pickupID={pickupID} onLogged={setPickupID} />} />
        <Route path="/envelope" element={<NewEnvelopeScreen pickupID={pickupID} onPickupID={setPickupID} />} />
        <Route path="/intakes/:id" element={<IntakeScreen roles={staff.roles} />} />
        <Route path="/shred" element={<ShredListScreen />} />
        <Route path="/releases" element={<ReleasesScreen />} />
        <Route path="/unmatched" element={<UnmatchedScreen />} />
        <Route path="/admin" element={<AdminScreen />} />
      </Routes>
    </HashRouter>
  );
}
