// Adds money through Stripe Checkout: a preset or a typed amount opens a
// top-up and sends the browser to its Checkout page. The balance changes
// only when Stripe reports the payment.
import { useState, type SyntheticEvent } from 'react';
import type { Mode } from '@/accounts/accounts-shared';
import { readCopy } from '@/copy/copy-shared';
import { TOP_UP_PRESET_CENTS, topUpViewSchema } from '@/payments/payments-shared';
import { Button } from '@/ui/button';
import { Field, TextInput } from '@/ui/form-controls';
import { dashboardAPI } from '@/web/api-client';
import { ErrorNotice } from '@/web/error-notice';
import { formatCents } from '@/web/format-values';
import { parseDollars } from '@/web/parse-dollars';
import { useAction } from '@/web/use-action';

export function TopUpForm({ mode }: { mode: Mode }) {
  const [amount, setAmount] = useState('');
  const [unreadable, setUnreadable] = useState(false);
  const open = useAction(async (cents: number) => {
    const answer = await dashboardAPI.post({ mode, path: '/top_ups', body: { amount_cents: cents } }, topUpViewSchema);
    if (answer.kind === 'ok' && answer.value.checkout_url !== null) window.location.assign(answer.value.checkout_url);
    return answer;
  });
  const onSubmit = (event: SyntheticEvent) => {
    event.preventDefault();
    const cents = parseDollars(amount);
    setUnreadable(cents === null);
    if (cents !== null) void open.run(cents);
  };
  return (
    <div className="flex flex-col gap-3">
      <div className="flex flex-wrap gap-2">
        {TOP_UP_PRESET_CENTS.map((cents) => (
          <Button key={cents} busy={open.busy} onClick={() => void open.run(cents)}>{readCopy('COPY_DASH_TOP_UP_PRESET', { amount: formatCents(cents) })}</Button>
        ))}
      </div>
      <form className="flex max-w-lg flex-col gap-3" onSubmit={onSubmit}>
        <Field label={readCopy('COPY_DASH_TOP_UP_OTHER')} hint={readCopy('COPY_DASH_TOP_UP_BOUNDS')}>
          {({ id, describedBy }) => <TextInput id={id} aria-describedby={describedBy} inputMode="decimal" required value={amount} onChange={(event) => setAmount(event.target.value)} />}
        </Field>
        <Button type="submit" tone="secondary" busy={open.busy}>{readCopy('COPY_DASH_TOP_UP_PAY')}</Button>
      </form>
      <ErrorNotice code={unreadable ? 'parameter_invalid' : open.errorCode} />
    </div>
  );
}
