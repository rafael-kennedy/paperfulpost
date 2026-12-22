// The scan step: each scan page with what it matched, a typed hint for a
// page whose QR code did not decode, and finishing the scan.
import { readCopy } from '@/copy/copy-shared';
import { intakeAPI, type IntakeState } from '@/intake/intake-api-client';
import { Button } from '@/ui/button';
import { Field, TextInput } from '@/ui/form-controls';
import { Notice } from '@/ui/notice';
import { DocumentViewButton } from '@/web/document-view-button';
import { useState } from 'react';

type StepProps = { readonly intake: IntakeState; readonly onChange: (intake: IntakeState) => void };

function HintForm({ intake, scanPage, onChange }: StepProps & { readonly scanPage: number }) {
  const [hint, setHint] = useState('');
  const [requestID, setRequestID] = useState('');
  const [failure, setFailure] = useState<string | null>(null);
  const fixed = intake.requests.length === 1;
  const submit = async () => {
    const answer = await intakeAPI.matchHint(intake.id, { scanPage, hint, requestID: fixed ? null : requestID.trim() });
    if (answer.kind === 'error') {
      setFailure(readCopy('COPY_INTAKE_ERROR', { code: answer.code }));
      return;
    }
    setFailure(answer.value.matched === false ? readCopy('COPY_INTAKE_HINT_FAILED') : null);
    onChange(answer.value);
  };
  return (
    <div className="grid gap-2">
      <Field label={readCopy('COPY_INTAKE_HINT')}>{({ id }) => <TextInput id={id} value={hint} onChange={(event) => setHint(event.target.value)} />}</Field>
      {fixed ? null : (
        <Field label={readCopy('COPY_INTAKE_REQUEST_ID')}>{({ id }) => <TextInput id={id} value={requestID} onChange={(event) => setRequestID(event.target.value)} />}</Field>
      )}
      <Button tone="secondary" size="small" onClick={() => void submit()}>{readCopy('COPY_INTAKE_MATCH_HINT')}</Button>
      {failure === null ? null : <Notice tone="danger">{failure}</Notice>}
    </div>
  );
}

function describeMatch(page: IntakeState['pages'][number]): string {
  if (page.test_page) return readCopy('COPY_INTAKE_TEST_PAGE');
  if (page.duplicate) return readCopy('COPY_INTAKE_DUPLICATE');
  return readCopy('COPY_INTAKE_MATCHED', { page: page.page, method: page.match_method });
}

type Finished = { readonly kind: 'finished'; readonly outcome: string } | { readonly kind: 'error'; readonly code: string };

export function MatchStep({ intake, onChange, onFinished }: StepProps & { readonly onFinished: (outcome: string) => void }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const finish = async () => {
    setBusy(true);
    const answer = await intakeAPI.finishScan(intake.id);
    const finished: Finished = answer.kind === 'ok' ? { kind: 'finished', outcome: answer.value.outcome } : { kind: 'error', code: answer.code };
    setBusy(false);
    if (finished.kind === 'finished') onFinished(finished.outcome);
    else setError(finished.code);
  };
  const numbers = Array.from({ length: intake.scan_page_count }, (_unused, index) => index + 1);
  return (
    <div className="grid gap-3">
      <DocumentViewButton intakeID={intake.id} view={{ scanPage: null, kind: 'envelope' }} label={readCopy('COPY_STAFF_VIEW_ENVELOPE')} />
      <ol className="grid gap-3">
        {numbers.map((scanPage) => {
          const matched = intake.pages.find((page) => page.scan_page === scanPage);
          return (
            <li key={scanPage} className="grid gap-1 border-t border-rule pt-2" data-scan-page={scanPage}>
              <p className="font-medium">{readCopy('COPY_INTAKE_SCAN_PAGE', { page: scanPage })}</p>
              <p className={matched === undefined ? 'text-ink-soft' : undefined}>{matched === undefined ? readCopy('COPY_INTAKE_UNMATCHED') : describeMatch(matched)}</p>
              <DocumentViewButton intakeID={intake.id} view={{ scanPage, kind: 'upload' }} label={readCopy('COPY_STAFF_VIEW_UPLOAD', { page: scanPage })} />
              {matched === undefined ? <HintForm intake={intake} scanPage={scanPage} onChange={onChange} /> : null}
            </li>
          );
        })}
      </ol>
      <Button busy={busy} onClick={() => void finish()}>{readCopy('COPY_INTAKE_FINISH_SCAN')}</Button>
      {error === null ? null : <Notice tone="danger">{readCopy('COPY_INTAKE_ERROR', { code: error })}</Notice>}
    </div>
  );
}
