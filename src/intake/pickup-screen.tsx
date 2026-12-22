// Pickup: the mailbox and how many envelopes came out of it. The pickup's
// ID is kept for the envelopes opened next.
import { useState } from 'react';
import { Link } from 'react-router';
import { readCopy } from '@/copy/copy-shared';
import { intakeAPI } from '@/intake/intake-api-client';
import { Button } from '@/ui/button';
import { Field, TextInput } from '@/ui/form-controls';
import { Notice } from '@/ui/notice';

export function PickupScreen({ pickupID, onLogged }: { readonly pickupID: string; readonly onLogged: (pickupID: string) => void }) {
  const [box, setBox] = useState('');
  const [count, setCount] = useState('1');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const submit = async () => {
    setBusy(true);
    const answer = await intakeAPI.logPickup({ box: box.trim(), envelopeCount: Number.parseInt(count, 10) || 0 });
    setError(answer.kind === 'ok' ? null : answer.code);
    if (answer.kind === 'ok') onLogged(answer.value.id);
    setBusy(false);
  };
  return (
    <section className="grid gap-3">
      <h2 className="text-xl">{readCopy('COPY_STAFF_NAV_PICKUP')}</h2>
      <Field label={readCopy('COPY_INTAKE_BOX')}>{({ id }) => <TextInput id={id} value={box} onChange={(event) => setBox(event.target.value)} />}</Field>
      <Field label={readCopy('COPY_INTAKE_ENVELOPE_COUNT')}>{({ id }) => <TextInput id={id} inputMode="numeric" value={count} onChange={(event) => setCount(event.target.value)} />}</Field>
      <Button busy={busy} onClick={() => void submit()}>{readCopy('COPY_INTAKE_LOG_PICKUP')}</Button>
      {error === null ? null : <Notice tone="danger">{readCopy('COPY_INTAKE_ERROR', { code: error })}</Notice>}
      {pickupID === '' ? null : (
        <p>{readCopy('COPY_INTAKE_PICKUP', { pickup: pickupID })} <Link className="underline" to="/envelope">{readCopy('COPY_STAFF_NAV_ENVELOPE')}</Link></p>
      )}
    </section>
  );
}
