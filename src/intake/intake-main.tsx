// The intake page's entry (intake.html, built by vite.staff.config.ts into
// dist-staff/, which only the staff Worker serves).
import '@/ui/tokens.css';
import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { IntakePage } from '@/intake/intake-page';

const root = document.getElementById('root');
if (root !== null) {
  createRoot(root).render(
    <StrictMode>
      <IntakePage />
    </StrictMode>,
  );
}
