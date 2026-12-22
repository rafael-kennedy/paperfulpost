// The dashboard's frame: the wordmark, the screens, the test/live switch
// and sign out. Links keep the mode.
import type { ReactNode } from 'react';
import { Link, NavLink, useSearchParams } from 'react-router';
import { MODES, type Mode } from '@/accounts/accounts-shared';
import { noContentSchema } from '@/auth/auth-shared';
import { readCopy, type CopyKey } from '@/copy/copy-shared';
import { Button } from '@/ui/button';
import { Notice } from '@/ui/notice';
import { PillSwitch } from '@/ui/pill-switch';
import { authAPI, SIGN_IN_PAGE } from '@/web/api-client';
import { BrandWordmark } from '@/web/brand-wordmark';
import { DASHBOARD_PATHS } from '@/web/dashboard-paths-shared';
import { ErrorNotice } from '@/web/error-notice';
import { LiveGate } from '@/web/live-gate';
import { useAction } from '@/web/use-action';
import { useGoLive } from '@/web/use-go-live';
import { buildModeHref, useMode } from '@/web/use-mode';
import type { Session } from '@/web/use-session';

const NAV: readonly { readonly to: string; readonly label: CopyKey }[] = [
  { to: DASHBOARD_PATHS.overview, label: 'COPY_DASH_NAV_OVERVIEW' },
  { to: DASHBOARD_PATHS.keys, label: 'COPY_DASH_NAV_KEYS' },
  { to: DASHBOARD_PATHS.webhooks, label: 'COPY_DASH_NAV_WEBHOOKS' },
  { to: DASHBOARD_PATHS.requests, label: 'COPY_DASH_NAV_REQUESTS' },
  { to: DASHBOARD_PATHS.events, label: 'COPY_DASH_NAV_EVENTS' },
  { to: DASHBOARD_PATHS.balance, label: 'COPY_DASH_NAV_BALANCE' },
  { to: DASHBOARD_PATHS.settings, label: 'COPY_DASH_NAV_SETTINGS' },
];

const MODE_LABELS: Record<Mode, CopyKey> = { test: 'COPY_DASH_MODE_TEST', live: 'COPY_DASH_MODE_LIVE' };

function ModeSwitch() {
  const mode = useMode();
  const [params, setParams] = useSearchParams();
  const change = (next: Mode) => {
    const updated = new URLSearchParams(params);
    if (next === 'live') updated.set('mode', next);
    else updated.delete('mode');
    setParams(updated);
  };
  return <PillSwitch label={readCopy('COPY_DASH_MODE_LABEL')} value={mode} onChange={change} options={MODES.map((value) => ({ value, label: readCopy(MODE_LABELS[value]) }))} />;
}

function SignOutButton() {
  // A full page load, so nothing of this session stays in memory.
  const signOut = useAction(async () => {
    const answer = await authAPI.post({ path: '/sign-out' }, noContentSchema);
    if (answer.kind === 'ok') window.location.assign(SIGN_IN_PAGE);
    return answer;
  });
  return (
    <>
      <Button tone="secondary" size="small" busy={signOut.busy} onClick={() => void signOut.run(undefined)}>{readCopy('COPY_DASH_SIGN_OUT')}</Button>
      <ErrorNotice code={signOut.errorCode} />
    </>
  );
}

function AccountNotices() {
  const mode = useMode();
  const goLive = useGoLive();
  const frozen = goLive.data?.kind === 'ok' && goLive.data.value.frozen;
  return (
    <div className="mb-6 flex flex-col gap-3 empty:hidden">
      {mode === 'test' ? <p className="text-sm text-ink-soft">{readCopy('COPY_DASH_TEST_MODE_NOTE')}</p> : null}
      {frozen ? <Notice tone="danger" title={readCopy('COPY_DASH_ERROR_ACCOUNT_FROZEN')} /> : null}
    </div>
  );
}

export function AppShell({ session, children }: { session: Session; children: ReactNode }) {
  const mode = useMode();
  return (
    <div className="flex min-h-screen flex-col">
      <a href="#main" className="sr-only focus:not-sr-only">{readCopy('COPY_DASH_SKIP_TO_CONTENT')}</a>
      <header className="border-b border-rule">
        <div className="mx-auto flex max-w-5xl flex-wrap items-center justify-between gap-4 px-6 pt-4 pb-3">
          <Link to={buildModeHref(DASHBOARD_PATHS.overview, mode)}><BrandWordmark /></Link>
          <div className="flex flex-wrap items-center gap-3 print:hidden">
            <ModeSwitch />
            <span className="text-sm text-ink-soft">{session.email}</span>
            <SignOutButton />
          </div>
        </div>
        <nav aria-label={readCopy('COPY_DASH_NAV_LABEL')} className="mx-auto flex max-w-5xl flex-wrap gap-5 px-6 pb-3 print:hidden">
          {NAV.map((link) => (
            <NavLink
              key={link.to}
              to={buildModeHref(link.to, mode)}
              end={link.to === DASHBOARD_PATHS.overview}
              className={({ isActive }) => (isActive ? 'text-ink underline decoration-brand-green decoration-4 underline-offset-8' : 'text-ink-soft no-underline hover:text-ink')}
            >
              {readCopy(link.label)}
            </NavLink>
          ))}
        </nav>
      </header>
      <main id="main" className="mx-auto w-full max-w-5xl flex-1 px-6 py-8">
        <AccountNotices />
        <LiveGate>{children}</LiveGate>
      </main>
    </div>
  );
}

export function PageTitle({ children }: { children: ReactNode }) {
  return <h1 className="mb-6 text-3xl">{children}</h1>;
}
