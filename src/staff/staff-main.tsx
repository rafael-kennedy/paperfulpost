// The staff console page's entry (staff.html, built by
// vite.staff.config.ts into dist-staff/, which only the staff Worker
// serves).
import '@/ui/tokens.css';
import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { StaffConsole } from '@/staff/staff-console';
import { StaffRoutes } from '@/web/staff-routes';

const root = document.getElementById('root');
if (root !== null) {
  createRoot(root).render(
    <StrictMode>
      <StaffConsole>{(staff) => <StaffRoutes staff={staff} />}</StaffConsole>
    </StrictMode>,
  );
}
