// The auth pages' entry (auth.html, built by vite.auth.config.ts into
// dist-auth/, which only the auth Worker serves). Every page is this one
// document; the path picks the page.
import '@/ui/tokens.css';
import { StrictMode, type ComponentType } from 'react';
import { createRoot } from 'react-dom/client';
import { AUTH_PAGE_PATH, type AuthPage } from '@/auth/auth-shared';
import { CompleteSignUpPage, SignUpPage } from '@/auth/sign-up-pages';
import { ConfirmEmailChangePage, ForgotPasswordPage, ResetPasswordPage, SignInPage } from '@/auth/sign-in-pages';

const PAGES: Readonly<Record<AuthPage, ComponentType>> = {
  'sign-up': SignUpPage,
  'complete-sign-up': CompleteSignUpPage,
  'sign-in': SignInPage,
  'forgot-password': ForgotPasswordPage,
  'reset-password': ResetPasswordPage,
  'confirm-email-change': ConfirmEmailChangePage,
};

function readPage(): ComponentType {
  const name = window.location.pathname.slice(AUTH_PAGE_PATH.length + 1);
  const page = Object.entries(PAGES).find(([key]) => key === name);
  return page === undefined ? SignInPage : page[1];
}

const root = document.getElementById('root');
if (root !== null) {
  const Page = readPage();
  createRoot(root).render(
    <StrictMode>
      <Page />
    </StrictMode>,
  );
}
