// Webhook endpoints of the mode: add one (its signing secret shown once)
// and manage each.
import { useState } from 'react';
import type { Mode } from '@/accounts/accounts-shared';
import { readCopy } from '@/copy/copy-shared';
import { Button } from '@/ui/button';
import { webhookEndpointViewSchema, type WebhookEndpointView } from '@/webhooks/webhooks-shared';
import { dashboardAPI } from '@/web/api-client';
import { PageTitle } from '@/web/app-shell';
import { EndpointCard } from '@/web/endpoint-card';
import { EndpointForm, type EndpointInput } from '@/web/endpoint-form';
import { ErrorNotice } from '@/web/error-notice';
import { SecretReveal } from '@/web/secret-reveal';
import { useAction } from '@/web/use-action';
import { useMode } from '@/web/use-mode';
import { usePagedList } from '@/web/use-paged-list';

function WebhooksPanel({ mode }: { mode: Mode }) {
  const list = usePagedList<WebhookEndpointView>({ mode, path: '/v1/webhook_endpoints', entry: webhookEndpointViewSchema });
  const [secret, setSecret] = useState<string | null>(null);
  // A new form after each add, so its fields start empty.
  const [added, setAdded] = useState(0);
  const create = useAction(async (input: EndpointInput) => dashboardAPI.post({ mode, path: '/v1/webhook_endpoints', body: input }, webhookEndpointViewSchema));
  const onCreate = async (input: EndpointInput) => {
    const answer = await create.run(input);
    if (answer.kind !== 'ok') return;
    setSecret(answer.value.secret);
    setAdded(added + 1);
    await list.reload();
  };
  return (
    <div className="flex flex-col gap-6">
      <EndpointForm key={added} initial={{ url: '', enabled_events: ['*'] }} submitLabel="COPY_DASH_WEBHOOKS_ADD" busy={create.busy} onSubmit={(input) => void onCreate(input)} />
      <ErrorNotice code={create.errorCode} />
      {secret === null ? null : <SecretReveal title="COPY_DASH_WEBHOOKS_NEW" secret={secret} onDone={() => setSecret(null)} />}
      <ErrorNotice code={list.errorCode} />
      {list.loading ? <p>{readCopy('COPY_DASH_LOADING')}</p> : null}
      {!list.loading && list.errorCode === null && list.entries.length === 0 ? <p className="text-ink-soft">{readCopy('COPY_DASH_WEBHOOKS_EMPTY')}</p> : null}
      {list.entries.map((endpoint) => <EndpointCard key={endpoint.id} mode={mode} endpoint={endpoint} onChanged={() => void list.reload()} />)}
      {list.hasMore ? <Button tone="secondary" size="small" busy={list.loadingMore} onClick={list.loadMore}>{readCopy('COPY_DASH_LOAD_MORE')}</Button> : null}
    </div>
  );
}

export function WebhooksScreen() {
  const mode = useMode();
  return (
    <>
      <PageTitle>{readCopy('COPY_DASH_NAV_WEBHOOKS')}</PageTitle>
      <WebhooksPanel key={mode} mode={mode} />
    </>
  );
}
