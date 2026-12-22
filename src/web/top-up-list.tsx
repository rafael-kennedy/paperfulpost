// The latest top-ups of the mode.
import { useQuery } from '@tanstack/react-query';
import type { Mode } from '@/accounts/accounts-shared';
import { readCopy, type CopyKey } from '@/copy/copy-shared';
import { topUpListSchema, type TopUpView } from '@/payments/payments-shared';
import { DataTable } from '@/ui/data-table';
import { dashboardAPI } from '@/web/api-client';
import { formatCents, formatTime } from '@/web/format-values';
import { QueryResult } from '@/web/query-result';

const STATUS_COPY: Record<TopUpView['status'], CopyKey> = {
  pending: 'COPY_DASH_TOP_UP_PENDING', paid: 'COPY_DASH_TOP_UP_STATUS_PAID', expired: 'COPY_DASH_TOP_UP_EXPIRED',
};
const DISPUTE_COPY: Record<NonNullable<TopUpView['dispute_status']>, CopyKey> = {
  open: 'COPY_DASH_DISPUTE_OPEN', won: 'COPY_DASH_DISPUTE_WON', warning_closed: 'COPY_DASH_DISPUTE_CLOSED', lost: 'COPY_DASH_DISPUTE_LOST',
};

function describeStatus(topUp: TopUpView): string {
  const status = readCopy(STATUS_COPY[topUp.status]);
  return topUp.dispute_status === null ? status : `${status}, ${readCopy(DISPUTE_COPY[topUp.dispute_status])}`;
}

function TopUpTable({ topUps }: { topUps: readonly TopUpView[] }) {
  if (topUps.length === 0) return <p className="text-ink-soft">{readCopy('COPY_DASH_TOP_UP_EMPTY')}</p>;
  const columns: readonly CopyKey[] = ['COPY_DASH_CREATED', 'COPY_DASH_PRICE_AMOUNT', 'COPY_DASH_STATUS'];
  const rows = topUps.map((topUp) => ({ id: topUp.id, cells: [formatTime(topUp.created), formatCents(topUp.amount_cents), describeStatus(topUp)] }));
  return <DataTable label={readCopy('COPY_DASH_TOP_UP_RECENT')} columns={columns.map((column) => readCopy(column))} rows={rows} />;
}

export function TopUpList({ mode }: { mode: Mode }) {
  const topUps = useQuery({ queryKey: ['top_ups', mode, 'list'], queryFn: async () => dashboardAPI.get({ mode, path: '/top_ups' }, topUpListSchema) });
  return <QueryResult answer={topUps.data}>{(value) => <TopUpTable topUps={value.data} />}</QueryResult>;
}
