// Every screen of the staff console. Hash paths, so the staff Worker serves
// the one page and no screen's path reaches it.
import { useState } from 'react';
import { HashRouter, NavLink, Route, Routes } from 'react-router';
import { readCopy, type CopyKey } from '@/copy/copy-shared';
import { IntakeScreen } from '@/intake/intake-screen';
import { NewEnvelopeScreen } from '@/intake/new-envelope-screen';
import { PickupScreen } from '@/intake/pickup-screen';
import { WorkListScreen } from '@/intake/work-list-screen';
import type { StaffMember } from '@/staff/staff-shared';

const NAVIGATION = [
  { path: '/', label: 'COPY_STAFF_NAV_WORK' },
  { path: '/pickup', label: 'COPY_STAFF_NAV_PICKUP' },
  { path: '/envelope', label: 'COPY_STAFF_NAV_ENVELOPE' },
] as const satisfies readonly { path: string; label: CopyKey }[];

export function StaffRoutes({ staff }: { readonly staff: StaffMember }) {
  const [pickupID, setPickupID] = useState('');
  return (
    <HashRouter>
      <nav className="flex gap-4">
        {NAVIGATION.map(({ path, label }) => <NavLink key={path} to={path} end className={({ isActive }) => (isActive ? 'underline font-semibold' : 'underline')}>{readCopy(label)}</NavLink>)}
      </nav>
      <Routes>
        <Route path="/" element={<WorkListScreen roles={staff.roles} />} />
        <Route path="/pickup" element={<PickupScreen pickupID={pickupID} onLogged={setPickupID} />} />
        <Route path="/envelope" element={<NewEnvelopeScreen pickupID={pickupID} onPickupID={setPickupID} />} />
        <Route path="/intakes/:id" element={<IntakeScreen />} />
      </Routes>
    </HashRouter>
  );
}
