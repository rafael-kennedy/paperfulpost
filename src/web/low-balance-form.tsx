// The balance.low threshold, one for both modes: an empty amount turns the
// event off.
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useState, type SyntheticEvent } from 'react';
import { lowBalanceViewSchema } from '@/accounts/accounts-shared';
import { readCopy } from '@/copy/copy-shared';
import { Button } from '@/ui/button';
import { Field, TextInput } from '@/ui/form-controls';
import { Notice } from '@/ui/notice';
import { dashboardAPI } from '@/web/api-client';
import { ErrorNotice } from '@/web/error-notice';
import { parseDollars } from '@/web/parse-dollars';
import { QueryResult } from '@/web/query-result';
import { useAction } from '@/web/use-action';

const QUERY_KEY = ['low_balance'] as const;

function ThresholdForm({ current }: { current: number | null }) {
  const queryClient = useQueryClient();
  const [amount, setAmount] = useState(current === null ? '' : (current / 100).toFixed(2));
  const [unreadable, setUnreadable] = useState(false);
  const [saved, setSaved] = useState(false);
  const save = useAction(async (cents: number | null) =>
    dashboardAPI.post({ mode: 'test', path: '/low_balance', body: { low_balance_cents: cents } }, lowBalanceViewSchema));
  const submit = async (event: SyntheticEvent) => {
    event.preventDefault();
    setSaved(false);
    const cents = amount.trim() === '' ? null : parseDollars(amount);
    const bad = cents === null && amount.trim() !== '';
    setUnreadable(bad);
    if (bad) return;
    const answer = await save.run(cents);
    if (answer.kind === 'error') return;
    setSaved(true);
    await queryClient.invalidateQueries({ queryKey: QUERY_KEY });
  };
  return (
    <form className="flex flex-col gap-3" onSubmit={(event) => void submit(event)}>
      <Field label={readCopy('COPY_DASH_LOW_BALANCE_AMOUNT')} hint={readCopy('COPY_DASH_LOW_BALANCE_HINT')}>
        {({ id, describedBy }) => <TextInput id={id} aria-describedby={describedBy} inputMode="decimal" value={amount} onChange={(event) => setAmount(event.target.value)} />}
      </Field>
      <Button type="submit" size="small" busy={save.busy}>{readCopy('COPY_DASH_SAVE')}</Button>
      {saved ? <Notice tone="success" title={readCopy('COPY_DASH_SAVED')} /> : null}
      <ErrorNotice code={unreadable ? 'parameter_invalid' : save.errorCode} />
    </form>
  );
}

export function LowBalanceForm() {
  const threshold = useQuery({ queryKey: QUERY_KEY, queryFn: async () => dashboardAPI.get({ mode: 'test', path: '/low_balance' }, lowBalanceViewSchema) });
  return <QueryResult answer={threshold.data}>{(value) => <ThresholdForm current={value.low_balance_cents} />}</QueryResult>;
}
