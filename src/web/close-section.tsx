// Closing the account: first any original still held (no release is offered
// after close), then an export of each mode's data, then the close itself,
// which asks for a step-up. A failed export never blocks the close.
import { useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import { Link } from 'react-router';
import type { Mode } from '@/accounts/accounts-shared';
import { accountCloseCheckSchema, accountCloseStartedSchema, accountExportViewSchema, type AccountCloseCheck } from '@/account-close/account-close-shared';
import { readCopy, type CopyKey } from '@/copy/copy-shared';
import { Button } from '@/ui/button';
import { CheckboxField } from '@/ui/form-controls';
import { Notice } from '@/ui/notice';
import { dashboardAPI, SIGN_IN_PAGE } from '@/web/api-client';
import { ConfirmButton } from '@/web/confirm-button';
import { DASHBOARD_PATHS } from '@/web/dashboard-paths-shared';
import { ErrorNotice } from '@/web/error-notice';
import { formatTime } from '@/web/format-values';
import { QueryResult } from '@/web/query-result';
import { StepUpOutcome } from '@/web/step-up-outcome';
import { useAction } from '@/web/use-action';
import { useGoLive } from '@/web/use-go-live';
import { buildModeHref } from '@/web/use-mode';
import { useStepUpAction } from '@/web/use-step-up-action';

const EXPORT_COPY: Record<Mode, CopyKey> = { test: 'COPY_DASH_EXPORT_TEST', live: 'COPY_DASH_EXPORT_LIVE' };

function HeldOriginals({ mode }: { mode: Mode }) {
  const check = useQuery({ queryKey: ['account_close', mode], queryFn: async () => dashboardAPI.get({ mode, path: '/account_close' }, accountCloseCheckSchema) });
  const list = (held: AccountCloseCheck['held_originals']) => (held.length === 0 ? null : (
    <Notice tone="danger" title={readCopy('COPY_DASH_CLOSE_HELD')}>
      <ul>
        {held.map((original) => (
          <li key={original.signature_request}>
            <Link to={buildModeHref(`${DASHBOARD_PATHS.requests}/${original.signature_request}`, mode)}>{original.signature_request}</Link>
            {original.release?.status === 'pending' ? ` (${readCopy('COPY_DASH_CLOSE_RELEASE_PENDING')})` : null}
          </li>
        ))}
      </ul>
    </Notice>
  ));
  return <QueryResult answer={check.data}>{(value) => list(value.held_originals)}</QueryResult>;
}

// Each press makes a fresh export, kept for a day.
function ExportButton({ mode, onTried }: { mode: Mode; onTried: () => void }) {
  const create = useAction(async () => dashboardAPI.post({ mode, path: '/account_exports' }, accountExportViewSchema));
  const [ready, setReady] = useState<{ id: string; expires: string } | null>(null);
  const run = async () => {
    setReady(null);
    const answer = await create.run(undefined);
    if (answer.kind === 'ok') setReady(answer.value);
    onTried();
  };
  return (
    <div className="flex flex-col gap-2">
      <Button tone="secondary" busy={create.busy} onClick={() => void run()}>{readCopy(EXPORT_COPY[mode])}</Button>
      {ready === null ? null : (
        <p>
          <a href={`/dashboard/api/${mode}/account_exports/${ready.id}/download`} download>{readCopy('COPY_DASH_EXPORT_DOWNLOAD')}</a>
          <span className="text-ink-soft">{` (${readCopy('COPY_DASH_EXPORT_UNTIL', { time: formatTime(ready.expires) })})`}</span>
        </p>
      )}
      <ErrorNotice code={create.errorCode} />
    </div>
  );
}

function CloseSteps({ modes }: { modes: readonly Mode[] }) {
  const [exportTried, setExportTried] = useState(false);
  const [skipExport, setSkipExport] = useState(false);
  const [closing, setClosing] = useState(false);
  const close = useStepUpAction(async () => dashboardAPI.post({ mode: 'test', path: '/account_close' }, accountCloseStartedSchema), () => setClosing(true));
  if (closing) {
    return (
      <Notice tone="success" title={readCopy('COPY_DASH_CLOSE_STARTED')}>
        <a href={SIGN_IN_PAGE}>{readCopy('COPY_DASH_CLOSE_LEAVE')}</a>
      </Notice>
    );
  }
  return (
    <div className="flex flex-col gap-3">
      <p>{readCopy('COPY_DASH_CLOSE_BODY')}</p>
      {modes.map((mode) => <HeldOriginals key={mode} mode={mode} />)}
      <p>{readCopy('COPY_DASH_CLOSE_EXPORT_FIRST')}</p>
      {modes.map((mode) => <ExportButton key={mode} mode={mode} onTried={() => setExportTried(true)} />)}
      <CheckboxField label={readCopy('COPY_DASH_CLOSE_SKIP_EXPORT')} checked={skipExport} onChange={setSkipExport} />
      {exportTried || skipExport ? (
        <ConfirmButton label="COPY_DASH_CLOSE_BUTTON" confirm="COPY_DASH_CLOSE_CONFIRM" busy={close.busy} onConfirm={() => close.run(undefined)} />
      ) : null}
      <StepUpOutcome action={close} />
    </div>
  );
}

export function CloseSection() {
  const goLive = useGoLive();
  // Nothing live answers, so nothing live exists, until live mode is on.
  return <QueryResult answer={goLive.data}>{(status) => <CloseSteps modes={status.live_mode_enabled ? ['live', 'test'] : ['test']} />}</QueryResult>;
}
