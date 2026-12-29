// The sites of the mode that may show the signing page in a frame.
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useState, type SyntheticEvent } from 'react';
import { embedOriginListSchema, type Mode } from '@/accounts/accounts-shared';
import { readCopy } from '@/copy/copy-shared';
import { Button } from '@/ui/button';
import { Field, TextInput } from '@/ui/form-controls';
import { dashboardAPI } from '@/web/api-client';
import { ConfirmButton } from '@/web/confirm-button';
import { ErrorNotice } from '@/web/error-notice';
import { QueryResult } from '@/web/query-result';
import { useAction } from '@/web/use-action';

function Origins({ mode, origins }: { mode: Mode; origins: readonly string[] }) {
  const queryClient = useQueryClient();
  const [origin, setOrigin] = useState('');
  const write = useAction(async (change: { path: '/embed_origins' | '/embed_origins/remove'; origin: string }) =>
    dashboardAPI.post({ mode, path: change.path, body: { origin: change.origin } }, embedOriginListSchema));
  const reload = async () => queryClient.invalidateQueries({ queryKey: ['embed_origins', mode] });
  const add = async (event: SyntheticEvent) => {
    event.preventDefault();
    const answer = await write.run({ path: '/embed_origins', origin });
    if (answer.kind === 'error') return;
    setOrigin('');
    await reload();
  };
  const remove = async (stored: string) => {
    await write.run({ path: '/embed_origins/remove', origin: stored });
    await reload();
  };
  return (
    <div className="flex flex-col gap-3">
      {origins.length === 0 ? <p className="text-ink-soft">{readCopy('COPY_DASH_EMBED_EMPTY')}</p> : null}
      <ul className="flex flex-col gap-2">
        {origins.map((stored) => (
          <li key={stored} className="flex flex-wrap items-center gap-3">
            <code className="break-all">{stored}</code>
            <ConfirmButton label="COPY_DASH_EMBED_REMOVE" confirm="COPY_DASH_EMBED_REMOVE_CONFIRM" busy={write.busy} onConfirm={() => void remove(stored)} />
          </li>
        ))}
      </ul>
      <form className="flex max-w-lg flex-col gap-3" onSubmit={(event) => void add(event)}>
        <Field label={readCopy('COPY_DASH_EMBED_ORIGIN')} hint={readCopy('COPY_DASH_EMBED_HINT')}>
          {({ id, describedBy }) => <TextInput id={id} aria-describedby={describedBy} required value={origin} onChange={(event) => setOrigin(event.target.value)} />}
        </Field>
        <Button type="submit" size="small" busy={write.busy}>{readCopy('COPY_DASH_EMBED_ADD')}</Button>
      </form>
      <ErrorNotice code={write.errorCode} />
    </div>
  );
}

export function EmbedOriginsSection({ mode }: { mode: Mode }) {
  const origins = useQuery({ queryKey: ['embed_origins', mode], queryFn: async () => dashboardAPI.get({ mode, path: '/embed_origins' }, embedOriginListSchema) });
  return <QueryResult answer={origins.data}>{(value) => <Origins key={mode} mode={mode} origins={value.data} />}</QueryResult>;
}
