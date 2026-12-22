// Every screen of the dashboard. A screen not built yet shows its title.
import { Route, Routes } from 'react-router';
import { readCopy, type CopyKey } from '@/copy/copy-shared';
import { PageTitle } from '@/web/app-shell';
import { DASHBOARD_PATHS } from '@/web/dashboard-paths-shared';

function PendingPage({ title }: { title: CopyKey }) {
  return (
    <>
      <PageTitle>{readCopy(title)}</PageTitle>
      <p className="text-ink-soft">{readCopy('COPY_DASH_PAGE_PENDING')}</p>
    </>
  );
}

export function AppRoutes() {
  return (
    <Routes>
      <Route path={DASHBOARD_PATHS.overview} element={<PendingPage title="COPY_DASH_NAV_OVERVIEW" />} />
      <Route path={DASHBOARD_PATHS.keys} element={<PendingPage title="COPY_DASH_NAV_KEYS" />} />
      <Route path={DASHBOARD_PATHS.webhooks} element={<PendingPage title="COPY_DASH_NAV_WEBHOOKS" />} />
      <Route path={DASHBOARD_PATHS.requests} element={<PendingPage title="COPY_DASH_NAV_REQUESTS" />} />
      <Route path={DASHBOARD_PATHS.events} element={<PendingPage title="COPY_DASH_NAV_EVENTS" />} />
      <Route path={DASHBOARD_PATHS.balance} element={<PendingPage title="COPY_DASH_NAV_BALANCE" />} />
      <Route path={DASHBOARD_PATHS.settings} element={<PendingPage title="COPY_DASH_NAV_SETTINGS" />} />
      <Route path="*" element={<PageTitle>{readCopy('COPY_DASH_NOT_FOUND')}</PageTitle>} />
    </Routes>
  );
}
