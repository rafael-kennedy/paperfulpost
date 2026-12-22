// The overview: the balance numbers and, until live is unlocked, the
// go-live checklist. Live screens show the checklist through LiveGate, so
// it is added here only in test mode.
import { Link } from 'react-router';
import { readCopy } from '@/copy/copy-shared';
import { PageTitle } from '@/web/app-shell';
import { BalanceSummary } from '@/web/balance-summary';
import { DASHBOARD_PATHS } from '@/web/dashboard-paths-shared';
import { GoLiveChecklist } from '@/web/live-gate';
import { useGoLive } from '@/web/use-go-live';
import { buildModeHref, useMode } from '@/web/use-mode';

export function OverviewScreen() {
  const mode = useMode();
  const goLive = useGoLive();
  const status = goLive.data?.kind === 'ok' ? goLive.data.value : null;
  return (
    <>
      <PageTitle>{readCopy('COPY_DASH_NAV_OVERVIEW')}</PageTitle>
      <div className="flex flex-col gap-6">
        {mode === 'test' && status !== null && !(status.live_ready && status.live_mode_enabled) ? <GoLiveChecklist status={status} /> : null}
        <BalanceSummary mode={mode} />
        <p><Link to={buildModeHref(DASHBOARD_PATHS.balance, mode)}>{readCopy('COPY_DASH_BALANCE_MANAGE')}</Link></p>
      </div>
    </>
  );
}
