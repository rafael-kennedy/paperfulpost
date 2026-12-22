// One webhook endpoint: change it, rotate its signing secret, and see its
// recent deliveries, each with resend.
import { useState } from 'react';
import type { Mode } from '@/accounts/accounts-shared';
import { readCopy, type CopyKey } from '@/copy/copy-shared';
import { Button } from '@/ui/button';
import {
  webhookDeliveryViewSchema, webhookEndpointViewSchema, webhookSecretRotatedSchema, type WebhookDeliveryView, type WebhookEndpointView,
} from '@/webhooks/webhooks-shared';
import { dashboardAPI } from '@/web/api-client';
import { ConfirmButton } from '@/web/confirm-button';
import { EndpointForm, type EndpointInput } from '@/web/endpoint-form';
import { ErrorNotice } from '@/web/error-notice';
import { formatTime } from '@/web/format-values';
import { ListSection } from '@/web/list-section';
import { ResendButton } from '@/web/resend-button';
import { SecretReveal } from '@/web/secret-reveal';
import { useAction } from '@/web/use-action';
import { usePagedList } from '@/web/use-paged-list';

const DELIVERY_STATUS: Record<WebhookDeliveryView['status'], CopyKey> = {
  pending: 'COPY_DASH_DELIVERY_PENDING', succeeded: 'COPY_DASH_DELIVERY_SUCCEEDED', failed: 'COPY_DASH_DELIVERY_FAILED',
};

function Deliveries({ mode, endpointID }: { mode: Mode; endpointID: string }) {
  const list = usePagedList<WebhookDeliveryView>({ mode, path: `/webhook_endpoints/${endpointID}/deliveries`, entry: webhookDeliveryViewSchema });
  const rows = list.entries.map((delivery) => ({
    id: delivery.id,
    cells: [
      <code key="type">{delivery.event_type}</code>,
      formatTime(delivery.created),
      readCopy(DELIVERY_STATUS[delivery.status]),
      delivery.attempts,
      delivery.last_status_code ?? '',
      delivery.next_attempt === null ? '' : formatTime(delivery.next_attempt),
      <ResendButton key="resend" mode={mode} eventID={delivery.event} />,
    ],
  }));
  return (
    <div className="flex flex-col gap-2">
      <Button tone="secondary" size="small" onClick={() => void list.reload()}>{readCopy('COPY_DASH_REFRESH')}</Button>
      <ListSection
        list={list}
        label="COPY_DASH_WEBHOOKS_DELIVERIES"
        empty="COPY_DASH_WEBHOOKS_NO_DELIVERIES"
        columns={[
          'COPY_DASH_EVENTS_TYPE', 'COPY_DASH_CREATED', 'COPY_DASH_STATUS', 'COPY_DASH_WEBHOOKS_ATTEMPTS', 'COPY_DASH_WEBHOOKS_RESPONSE',
          'COPY_DASH_WEBHOOKS_NEXT', 'COPY_DASH_ACTIONS',
        ]}
        rows={rows}
      />
    </div>
  );
}

export function EndpointCard({ mode, endpoint, onChanged }: { mode: Mode; endpoint: WebhookEndpointView; onChanged: () => void }) {
  const [open, setOpen] = useState<'edit' | 'deliveries' | null>(null);
  const [secret, setSecret] = useState<string | null>(null);
  const rotate = useAction(async (id: string) => dashboardAPI.post({ mode, path: `/webhook_endpoints/${id}/rotate_secret` }, webhookSecretRotatedSchema));
  const update = useAction(async (input: EndpointInput) => dashboardAPI.post({ mode, path: `/v1/webhook_endpoints/${endpoint.id}`, body: input }, webhookEndpointViewSchema));
  const onRotate = async () => {
    const answer = await rotate.run(endpoint.id);
    if (answer.kind === 'ok') setSecret(answer.value.secret);
  };
  const onUpdate = async (input: EndpointInput) => {
    const answer = await update.run(input);
    if (answer.kind !== 'ok') return;
    setOpen(null);
    onChanged();
  };
  const show = (part: 'edit' | 'deliveries') => setOpen(open === part ? null : part);
  return (
    <section aria-label={endpoint.url} className="flex flex-col gap-3 border-b border-rule pb-4">
      <h2 className="text-lg break-all">{endpoint.url}</h2>
      <p className="text-sm text-ink-soft">{endpoint.enabled_events.includes('*') ? readCopy('COPY_DASH_WEBHOOKS_ALL_EVENTS') : endpoint.enabled_events.join(', ')}</p>
      <div className="flex flex-wrap gap-2">
        <Button tone="secondary" size="small" aria-expanded={open === 'deliveries'} onClick={() => show('deliveries')}>{readCopy('COPY_DASH_WEBHOOKS_DELIVERIES')}</Button>
        <Button tone="secondary" size="small" aria-expanded={open === 'edit'} onClick={() => show('edit')}>{readCopy('COPY_DASH_WEBHOOKS_EDIT')}</Button>
        <ConfirmButton label="COPY_DASH_WEBHOOKS_ROTATE" confirm="COPY_DASH_WEBHOOKS_ROTATE_CONFIRM" busy={rotate.busy} onConfirm={() => void onRotate()} />
      </div>
      <ErrorNotice code={rotate.errorCode} />
      {secret === null ? null : <SecretReveal title="COPY_DASH_WEBHOOKS_ROTATED" secret={secret} onDone={() => setSecret(null)} />}
      {open === 'edit' ? <EndpointForm initial={endpoint} submitLabel="COPY_DASH_WEBHOOKS_SAVE" busy={update.busy} onSubmit={(input) => void onUpdate(input)} /> : null}
      <ErrorNotice code={update.errorCode} />
      {open === 'deliveries' ? <Deliveries mode={mode} endpointID={endpoint.id} /> : null}
    </section>
  );
}
