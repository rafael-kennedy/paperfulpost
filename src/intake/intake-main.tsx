// The dev intake page's entry (intake.html, built by vite.intake.config.ts
// into dist-intake/, which only the intake-dev Worker serves).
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
