// The go-live checklist, always read in test mode: nothing live answers
// until live mode is switched on.
import { useQuery } from '@tanstack/react-query';
import { goLiveStatusSchema } from '@/legal/legal-shared';
import { dashboardAPI } from '@/web/api-client';

export const GO_LIVE_QUERY_KEY = ['go_live'] as const;

export function useGoLive() {
  return useQuery({ queryKey: GO_LIVE_QUERY_KEY, queryFn: async () => dashboardAPI.get({ mode: 'test', path: '/go_live' }, goLiveStatusSchema) });
}
