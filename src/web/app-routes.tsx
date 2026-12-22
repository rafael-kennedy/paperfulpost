// Every screen of the dashboard. A screen not built yet shows its title.
import { Route, Routes } from 'react-router';
import { readCopy, type CopyKey } from '@/copy/copy-shared';
import { PageTitle } from '@/web/app-shell';
import { DASHBOARD_PATHS } from '@/web/dashboard-paths-shared';
import { EventsScreen } from '@/web/events-screen';
import { KeysScreen } from '@/web/keys-screen';
import { RequestScreen } from '@/web/request-screen';
import { RequestsScreen } from '@/web/requests-screen';
import { WebhooksScreen } from '@/web/webhooks-screen';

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
      <Route path={DASHBOARD_PATHS.keys} element={<KeysScreen />} />
      <Route path={DASHBOARD_PATHS.webhooks} element={<WebhooksScreen />} />
      <Route path={DASHBOARD_PATHS.requests} element={<RequestsScreen />} />
      <Route path={`${DASHBOARD_PATHS.requests}/:id`} element={<RequestScreen />} />
      <Route path={DASHBOARD_PATHS.events} element={<EventsScreen />} />
      <Route path={DASHBOARD_PATHS.balance} element={<PendingPage title="COPY_DASH_NAV_BALANCE" />} />
      <Route path={DASHBOARD_PATHS.settings} element={<PendingPage title="COPY_DASH_NAV_SETTINGS" />} />
      <Route path="*" element={<PageTitle>{readCopy('COPY_DASH_NOT_FOUND')}</PageTitle>} />
    </Routes>
  );
}
