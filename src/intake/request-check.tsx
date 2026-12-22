// The verifier's ticks: each page's content and each field, then accept or
// refuse, per request. A bare list until the check screens replace it.
import { useEffect, useState } from 'react';
import { readCopy, type CopyKey } from '@/copy/copy-shared';
import { intakeAPI, type APIAnswer, type IntakeState } from '@/intake/intake-api-client';
import { CONTENT_RESULTS, FIELD_RESULTS, type CheckSheet } from '@/intake/intake-shared';
import { Button } from '@/ui/button';
import { Notice } from '@/ui/notice';

type StepProps = { readonly intake: IntakeState; readonly onChange: (intake: IntakeState) => void };

type CheckSheetState = { readonly kind: 'loading' } | { readonly kind: 'ready'; readonly sheet: CheckSheet } | { readonly kind: 'error'; readonly code: string };

const CONTENT_COPY = { matches: 'COPY_INTAKE_CONTENT_MATCHES', differs: 'COPY_INTAKE_CONTENT_DIFFERS' } as const satisfies Record<(typeof CONTENT_RESULTS)[number], CopyKey>;
const FIELD_COPY = {
  signed: 'COPY_INTAKE_FIELD_SIGNED', blank: 'COPY_INTAKE_FIELD_BLANK', unclear: 'COPY_INTAKE_FIELD_UNCLEAR', alternative_method: 'COPY_INTAKE_FIELD_ALTERNATIVE',
} as const satisfies Record<(typeof FIELD_RESULTS)[number], CopyKey>;

// One request's checks: each page's content result and each field's
// result, then the outcome. The scans and stamped pages are viewed beside
// it; the staff screens replace this list.
function RequestCheck({ intake, requestID, onChange }: StepProps & { readonly requestID: string }) {
  const [state, setState] = useState<CheckSheetState>({ kind: 'loading' });
  const [busy, setBusy] = useState(false);
  const reload = async () => {
    const answer = await intakeAPI.readCheckSheet(intake.id, requestID);
    setState(answer.kind === 'ok' ? { kind: 'ready', sheet: answer.value } : { kind: 'error', code: answer.code });
  };
  useEffect(() => {
    void reload();
  }, [intake.id, requestID]);
  const tick = async (call: () => Promise<APIAnswer<unknown>>) => {
    setBusy(true);
    const answer = await call();
    if (answer.kind === 'error') setState({ kind: 'error', code: answer.code });
    else await reload();
    setBusy(false);
  };
  const decide = async (outcome: 'signed' | 'refused') => {
    setBusy(true);
    const answer = await intakeAPI.recordOutcome(intake.id, { requestID, outcome });
    if (answer.kind === 'ok') onChange(answer.value);
    else setState({ kind: 'error', code: answer.code });
    setBusy(false);
  };
  if (state.kind === 'loading') return null;
  if (state.kind === 'error') return <Notice tone="danger">{readCopy('COPY_INTAKE_ERROR', { code: state.code })}</Notice>;
  const { sheet } = state;
  return (
    <div className="grid gap-2 border-t border-rule pt-2" data-request={requestID}>
      {sheet.pages.map((page) => (
        <div key={page.scan_page} className="flex flex-wrap items-center gap-2">
          <p>{readCopy('COPY_INTAKE_CHECK_PAGE', { page: page.page, scan: page.scan_page, result: page.content_result === null ? readCopy('COPY_INTAKE_CHECK_UNSET') : readCopy(CONTENT_COPY[page.content_result]) })}</p>
          {page.content_result === null ? CONTENT_RESULTS.map((result) => (
            <Button key={result} tone="secondary" size="small" busy={busy}
              onClick={() => void tick(async () => intakeAPI.checkContent(intake.id, { requestID, scanPage: page.scan_page, result }))}>{readCopy(CONTENT_COPY[result])}</Button>
          )) : null}
        </div>
      ))}
      {sheet.fields.map((field) => (
        <div key={field.position} className="flex flex-wrap items-center gap-2">
          <p>{readCopy('COPY_INTAKE_CHECK_FIELD', { position: field.position, page: field.page, result: field.result === null ? readCopy('COPY_INTAKE_CHECK_UNSET') : readCopy(FIELD_COPY[field.result]) })}</p>
          {field.result === null ? FIELD_RESULTS.map((result) => (
            <Button key={result} tone="secondary" size="small" busy={busy}
              onClick={() => void tick(async () => intakeAPI.checkField(intake.id, { requestID, position: field.position, result }))}>{readCopy(FIELD_COPY[result])}</Button>
          )) : null}
        </div>
      ))}
      <div className="flex flex-wrap gap-3">
        <Button busy={busy} onClick={() => void decide('signed')}>{readCopy('COPY_INTAKE_ACCEPT')}</Button>
        <Button tone="secondary" busy={busy} onClick={() => void decide('refused')}>{readCopy('COPY_INTAKE_REFUSE')}</Button>
      </div>
    </div>
  );
}

export function CheckStep({ intake, onChange }: StepProps) {
  const waiting = intake.requests.filter((request) => request.status === 'processing' && request.status_detail === 'received');
  return (
    <div className="grid gap-3">
      {waiting.map((request) => <RequestCheck key={request.request_id} intake={intake} requestID={request.request_id} onChange={onChange} />)}
    </div>
  );
}
