// Back from Stripe Checkout (?top_up=&checkout=success|cancel). The payment
// is credited by Stripe's own call to us, which may arrive after the
// browser does, so a successful return waits for the top-up to turn paid.
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useEffect } from 'react';
import { useSearchParams } from 'react-router';
import type { Mode } from '@/accounts/accounts-shared';
import { readCopy, type CopyKey } from '@/copy/copy-shared';
import { topUpListSchema } from '@/payments/payments-shared';
import { Notice } from '@/ui/notice';
import { dashboardAPI } from '@/web/api-client';
import { GO_LIVE_QUERY_KEY } from '@/web/use-go-live';

const POLL_MS = 2000;
const MAX_POLLS = 30;

function PaidWait({ mode, topUpID }: { mode: Mode; topUpID: string }) {
  const queryClient = useQueryClient();
  const topUps = useQuery({
    queryKey: ['top_ups', mode, 'return', topUpID],
    queryFn: async () => dashboardAPI.get({ mode, path: '/top_ups' }, topUpListSchema),
    refetchInterval: (query) => {
      const answer = query.state.data;
      const paid = answer?.kind === 'ok' && answer.value.data.some((topUp) => topUp.id === topUpID && topUp.status === 'paid');
      return paid || query.state.dataUpdateCount >= MAX_POLLS ? false : POLL_MS;
    },
  });
  const paid = topUps.data?.kind === 'ok' && topUps.data.value.data.some((topUp) => topUp.id === topUpID && topUp.status === 'paid');
  useEffect(() => {
    if (!paid) return;
    void queryClient.invalidateQueries({ queryKey: ['balance', mode] });
    void queryClient.invalidateQueries({ queryKey: ['top_ups', mode, 'list'] });
    void queryClient.invalidateQueries({ queryKey: GO_LIVE_QUERY_KEY });
  }, [paid, mode, queryClient]);
  const title: CopyKey = paid ? 'COPY_DASH_TOP_UP_PAID' : 'COPY_DASH_TOP_UP_WAITING';
  return <Notice tone={paid ? 'success' : 'plain'} title={readCopy(title)} />;
}

export function TopUpReturn({ mode }: { mode: Mode }) {
  const [params] = useSearchParams();
  const topUpID = params.get('top_up');
  const checkout = params.get('checkout');
  if (topUpID === null) return null;
  if (checkout === 'cancel') return <Notice title={readCopy('COPY_DASH_TOP_UP_CANCELED')} />;
  return checkout === 'success' ? <PaidWait mode={mode} topUpID={topUpID} /> : null;
}
