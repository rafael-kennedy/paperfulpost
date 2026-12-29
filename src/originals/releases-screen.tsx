// Confirmed releases to mail by USPS Priority Mail, oldest first, always in
// a Flat Rate Envelope (release_postage charges that envelope's price): the
// address is opened for the label only when asked (and audited), then the
// tracking number closes the release. One under legal hold is an admin's.
import { useState } from 'react';
import { z } from 'zod';
import { readCopy } from '@/copy/copy-shared';
import { releaseListItemSchema, type ReleaseListItem } from '@/originals/originals-shared';
import { Button } from '@/ui/button';
import { Field, TextInput } from '@/ui/form-controls';
import { staffAPI } from '@/web/staff-api';
import { StaffError } from '@/web/staff-error';
import { useStaffAction, useStaffRead } from '@/web/use-staff-action';

const listSchema = z.object({ data: z.array(releaseListItemSchema) });
const addressSchema = z.object({
  address: z.object({ name: z.string(), line1: z.string(), line2: z.string().optional(), city: z.string(), state: z.string(), postal_code: z.string() }),
});
const mailedSchema = z.object({ mailed: z.boolean() });
type Address = z.infer<typeof addressSchema>['address'];

function Release({ release, onMailed }: { readonly release: ReleaseListItem; readonly onMailed: () => void }) {
  const [address, setAddress] = useState<Address | null>(null);
  const [tracking, setTracking] = useState('');
  const { busy, error, run } = useStaffAction();
  const show = async () => run(async () => staffAPI.post({ path: `/originals/releases/${release.request_id}/address` }, addressSchema),
    (answer) => setAddress(answer.address));
  const mail = async () => run(async () => staffAPI.post(
    { path: '/originals/releases/mail', body: { request_id: release.request_id, tracking_number: tracking.replace(/\s/gu, '') } }, mailedSchema), onMailed);
  return (
    <div className="grid gap-2 border-t border-rule pt-2" data-request={release.request_id}>
      <p className="font-medium">{readCopy('COPY_STAFF_RELEASE_ROW', { request: release.request_id, sleeve: release.sleeve ?? '', confirmed: release.confirmed_at })}</p>
      {release.legal_hold ? <p>{readCopy('COPY_STAFF_LEGAL_HOLD')}</p> : null}
      {address === null
        ? <Button tone="secondary" size="small" busy={busy} onClick={() => void show()}>{readCopy('COPY_STAFF_SHOW_ADDRESS')}</Button>
        : <address>{[address.name, address.line1, address.line2 ?? '', `${address.city}, ${address.state} ${address.postal_code}`].filter((line) => line !== '').map((line) => <span key={line} className="block">{line}</span>)}</address>}
      <Field label={readCopy('COPY_STAFF_TRACKING')}>{({ id }) => <TextInput id={id} value={tracking} onChange={(event) => setTracking(event.target.value)} />}</Field>
      <Button size="small" busy={busy} disabled={tracking.trim() === ''} onClick={() => void mail()}>{readCopy('COPY_STAFF_MAILED')}</Button>
      <StaffError code={error} />
    </div>
  );
}

export function ReleasesScreen() {
  const { answer, reload } = useStaffRead('/originals/releases', listSchema);
  return (
    <section className="grid gap-3">
      <h2 className="text-xl">{readCopy('COPY_STAFF_NAV_RELEASES')}</h2>
      {answer?.kind === 'error' ? <StaffError code={answer.code} /> : null}
      {answer?.kind === 'ok' && answer.value.data.length === 0 ? <p>{readCopy('COPY_STAFF_WORK_EMPTY')}</p> : null}
      {answer?.kind === 'ok' ? answer.value.data.map((release) => <Release key={release.request_id} release={release} onMailed={() => void reload()} />) : null}
    </section>
  );
}
