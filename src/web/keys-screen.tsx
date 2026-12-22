// API keys of the mode: create (the raw key shown once) and revoke. A live
// key asks for a fresh password or authenticator check.
import { useState, type SyntheticEvent } from 'react';
import { apiKeyViewSchema, type APIKeyView, type Mode } from '@/accounts/accounts-shared';
import { readCopy } from '@/copy/copy-shared';
import { Button } from '@/ui/button';
import { Field, TextInput } from '@/ui/form-controls';
import { dashboardAPI } from '@/web/api-client';
import { PageTitle } from '@/web/app-shell';
import { ConfirmButton } from '@/web/confirm-button';
import { ErrorNotice } from '@/web/error-notice';
import { formatTime } from '@/web/format-values';
import { ListSection } from '@/web/list-section';
import { SecretReveal } from '@/web/secret-reveal';
import { StepUpPrompt } from '@/web/step-up-prompt';
import { useAction } from '@/web/use-action';
import { useMode } from '@/web/use-mode';
import { usePagedList } from '@/web/use-paged-list';

function CreateKeyForm({ mode, onCreated }: { mode: Mode; onCreated: (key: string) => void }) {
  const [name, setName] = useState('');
  const [steppingUp, setSteppingUp] = useState(false);
  const create = useAction(async (keyName: string) => dashboardAPI.post({ mode, path: '/api_keys', body: { name: keyName } }, apiKeyViewSchema));
  const submit = async () => {
    setSteppingUp(false);
    const answer = await create.run(name);
    if (answer.kind === 'error') {
      setSteppingUp(answer.code === 'step_up_required');
      return;
    }
    setName('');
    if (answer.value.key !== null) onCreated(answer.value.key);
  };
  const onSubmit = (event: SyntheticEvent) => {
    event.preventDefault();
    void submit();
  };
  return (
    <div className="flex flex-col gap-3">
      <form className="flex flex-wrap items-end gap-3" onSubmit={onSubmit}>
        <Field label={readCopy('COPY_DASH_KEYS_NAME')}>
          {({ id }) => <TextInput id={id} required maxLength={80} value={name} onChange={(event) => setName(event.target.value)} />}
        </Field>
        <Button type="submit" busy={create.busy}>{readCopy('COPY_DASH_KEYS_CREATE')}</Button>
      </form>
      {steppingUp ? <StepUpPrompt onConfirmed={() => void submit()} onCancel={() => setSteppingUp(false)} /> : <ErrorNotice code={create.errorCode} />}
    </div>
  );
}

function KeysPanel({ mode }: { mode: Mode }) {
  const list = usePagedList<APIKeyView>({ mode, path: '/api_keys', entry: apiKeyViewSchema });
  const [secret, setSecret] = useState<string | null>(null);
  const revoke = useAction(async (id: string) => dashboardAPI.post({ mode, path: `/api_keys/${id}/revoke` }, apiKeyViewSchema));
  const onRevoke = async (id: string) => {
    const answer = await revoke.run(id);
    if (answer.kind === 'ok') await list.reload();
  };
  const onCreated = (key: string) => {
    setSecret(key);
    void list.reload();
  };
  const rows = list.entries.map((key) => ({
    id: key.id,
    cells: [
      key.name,
      <code key="hint">{`…${key.hint}`}</code>,
      formatTime(key.created),
      key.revoked === null
        ? <ConfirmButton key="revoke" label="COPY_DASH_KEYS_REVOKE" confirm="COPY_DASH_KEYS_REVOKE_CONFIRM" busy={revoke.busy} onConfirm={() => void onRevoke(key.id)} />
        : readCopy('COPY_DASH_KEYS_REVOKED_ON', { time: formatTime(key.revoked) }),
    ],
  }));
  return (
    <div className="flex flex-col gap-6">
      <CreateKeyForm mode={mode} onCreated={onCreated} />
      {secret === null ? null : <SecretReveal title="COPY_DASH_KEYS_NEW" secret={secret} onDone={() => setSecret(null)} />}
      <ErrorNotice code={revoke.errorCode} />
      <ListSection
        list={list}
        label="COPY_DASH_NAV_KEYS"
        empty="COPY_DASH_KEYS_EMPTY"
        columns={['COPY_DASH_KEYS_NAME', 'COPY_DASH_KEYS_HINT', 'COPY_DASH_CREATED', 'COPY_DASH_ACTIONS']}
        rows={rows}
      />
    </div>
  );
}

export function KeysScreen() {
  const mode = useMode();
  return (
    <>
      <PageTitle>{readCopy('COPY_DASH_NAV_KEYS')}</PageTitle>
      {/* Keyed by mode, so a revealed key and typed input never carry over. */}
      <KeysPanel key={mode} mode={mode} />
    </>
  );
}
