// The dashboard's screens. The API Worker serves dashboard.html at each of
// these (and below it), and the SPA's router uses the same values.
import { TOP_UP_RETURN_PATH } from '@/payments/payments-shared';

export const DASHBOARD_PATHS = {
  overview: '/',
  keys: '/keys',
  webhooks: '/webhooks',
  requests: '/requests',
  events: '/events',
  balance: TOP_UP_RETURN_PATH,
  settings: '/settings',
} as const;
