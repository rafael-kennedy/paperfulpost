// Every screen of the dashboard.
import { Route, Routes } from 'react-router';
import { KEY_APPROVAL_PATH } from '@/accounts/accounts-shared';
import { readCopy } from '@/copy/copy-shared';
import { PageTitle } from '@/web/app-shell';
import { BalanceScreen } from '@/web/balance-screen';
import { DASHBOARD_PATHS } from '@/web/dashboard-paths-shared';
import { EventsScreen } from '@/web/events-screen';
import { KeyApprovalScreen } from '@/web/key-approval-screen';
import { KeysScreen } from '@/web/keys-screen';
import { OverviewScreen } from '@/web/overview-screen';
import { RequestScreen } from '@/web/request-screen';
import { RequestsScreen } from '@/web/requests-screen';
import { SettingsScreen } from '@/web/settings-screen';
import { WebhooksScreen } from '@/web/webhooks-screen';

export function AppRoutes() {
  return (
    <Routes>
      <Route path={DASHBOARD_PATHS.overview} element={<OverviewScreen />} />
      <Route path={DASHBOARD_PATHS.keys} element={<KeysScreen />} />
      <Route path={KEY_APPROVAL_PATH} element={<KeyApprovalScreen />} />
      <Route path={DASHBOARD_PATHS.webhooks} element={<WebhooksScreen />} />
      <Route path={DASHBOARD_PATHS.requests} element={<RequestsScreen />} />
      <Route path={`${DASHBOARD_PATHS.requests}/:id`} element={<RequestScreen />} />
      <Route path={DASHBOARD_PATHS.events} element={<EventsScreen />} />
      <Route path={DASHBOARD_PATHS.balance} element={<BalanceScreen />} />
      <Route path={DASHBOARD_PATHS.settings} element={<SettingsScreen />} />
      <Route path="*" element={<PageTitle>{readCopy('COPY_DASH_NOT_FOUND')}</PageTitle>} />
    </Routes>
  );
}
