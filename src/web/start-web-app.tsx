// The dashboard's entry (dashboard.html, built by vite.config.ts into
// dist/, which the API Worker serves on the app origin).
import '@/ui/tokens.css';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { BrowserRouter } from 'react-router';
import { AppRoutes } from '@/web/app-routes';
import { AppShell } from '@/web/app-shell';
import { RequireSignIn } from '@/web/use-session';

// Calls answer an error code instead of throwing, so there is nothing to
// retry.
const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false, staleTime: 30_000 } } });

const root = document.getElementById('root');
if (root !== null) {
  createRoot(root).render(
    <StrictMode>
      <QueryClientProvider client={queryClient}>
        <BrowserRouter>
          <RequireSignIn>{(session) => <AppShell session={session}><AppRoutes /></AppShell>}</RequireSignIn>
        </BrowserRouter>
      </QueryClientProvider>
    </StrictMode>,
  );
}
