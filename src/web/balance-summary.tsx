// The three balance numbers side by side: available, refundable and
// settled.
import { useQuery } from '@tanstack/react-query';
import type { Mode } from '@/accounts/accounts-shared';
import { balanceViewSchema, type BalanceView } from '@/billing/billing-shared';
import { readCopy, type CopyKey } from '@/copy/copy-shared';
import { dashboardAPI } from '@/web/api-client';
import { formatCents } from '@/web/format-values';
import { QueryResult } from '@/web/query-result';

function Figure({ label, hint, cents, detail }: { label: CopyKey; hint: CopyKey; cents: number; detail?: string }) {
  return (
    <div className="flex flex-col gap-1 border-l-2 border-rule-strong bg-paper-deep px-4 py-3">
      <dt className="text-ink-soft">{readCopy(label)}</dt>
      <dd className="text-2xl">{formatCents(cents)}</dd>
      <dd className="text-sm text-ink-soft">{detail ?? readCopy(hint)}</dd>
    </div>
  );
}

function Figures({ balance }: { balance: BalanceView }) {
  return (
    <dl className="grid gap-3 sm:grid-cols-3">
      <Figure label="COPY_DASH_BALANCE_AVAILABLE" hint="COPY_DASH_BALANCE_AVAILABLE_HINT" cents={balance.available} />
      <Figure label="COPY_DASH_BALANCE_REFUNDABLE" hint="COPY_DASH_BALANCE_REFUNDABLE_HINT" cents={balance.refundable} />
      <Figure
        label="COPY_DASH_BALANCE_SETTLED" hint="COPY_DASH_BALANCE_SETTLED" cents={balance.settled.current_month}
        detail={readCopy('COPY_DASH_BALANCE_SETTLED_ALL', { amount: formatCents(balance.settled.all_time) })}
      />
    </dl>
  );
}

export function BalanceSummary({ mode }: { mode: Mode }) {
  const balance = useQuery({ queryKey: ['balance', mode], queryFn: async () => dashboardAPI.get({ mode, path: '/v1/balance' }, balanceViewSchema) });
  return <QueryResult answer={balance.data}>{(value) => <Figures balance={value} />}</QueryResult>;
}
