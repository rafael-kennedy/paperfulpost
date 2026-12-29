// The balance screen: the three numbers, top-ups through Checkout (and the
// return from it), the low balance threshold and the ledger download.
import { readCopy } from '@/copy/copy-shared';
import { PageTitle } from '@/web/app-shell';
import { BalanceSummary } from '@/web/balance-summary';
import { LowBalanceForm } from '@/web/low-balance-form';
import { PageSection } from '@/web/page-section';
import { TopUpForm } from '@/web/top-up-form';
import { TopUpList } from '@/web/top-up-list';
import { TopUpReturn } from '@/web/top-up-return';
import { useMode } from '@/web/use-mode';

export function BalanceScreen() {
  const mode = useMode();
  return (
    <>
      <PageTitle>{readCopy('COPY_DASH_NAV_BALANCE')}</PageTitle>
      <div key={mode} className="flex flex-col gap-8">
        <TopUpReturn mode={mode} />
        <BalanceSummary mode={mode} />
        <PageSection title="COPY_DASH_TOP_UP_TITLE">
          <TopUpForm mode={mode} />
          <TopUpList mode={mode} />
        </PageSection>
        <PageSection title="COPY_DASH_LOW_BALANCE_TITLE"><LowBalanceForm /></PageSection>
        <PageSection title="COPY_DASH_LEDGER_TITLE">
          <p className="text-ink-soft">{readCopy('COPY_DASH_LEDGER_BODY')}</p>
          <p><a href={`/dashboard/api/${mode}/ledger.csv`} download>{readCopy('COPY_DASH_LEDGER_DOWNLOAD')}</a></p>
        </PageSection>
      </div>
    </>
  );
}
