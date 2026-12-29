// One claimed intake, from its scan to its paper: match its pages, answer
// for each request, look at the ink if one ordered it, then file or shred.
// The same person keeps it throughout, and may put it back at any point.
import { useCallback, useEffect, useState } from 'react';
import { Link, useParams } from 'react-router';
import { readCopy } from '@/copy/copy-shared';
import { AttestStep } from '@/intake/attest-step';
import { FileStep } from '@/intake/file-step';
import { intakeAPI, type IntakeState } from '@/intake/intake-api-client';
import { MatchStep } from '@/intake/match-step';
import { ReviewStep } from '@/intake/review-step';
import { Button } from '@/ui/button';
import { Notice } from '@/ui/notice';
import type { StaffAnswer } from '@/web/staff-api';

type State =
  | { readonly kind: 'loading' }
  | { readonly kind: 'open'; readonly intake: IntakeState }
  | { readonly kind: 'done'; readonly message: string }
  | { readonly kind: 'error'; readonly code: string };

function toState(answer: StaffAnswer<IntakeState>): State {
  return answer.kind === 'ok' ? { kind: 'open', intake: answer.value } : { kind: 'error', code: answer.code };
}

type StepProps = { readonly intake: IntakeState; readonly onState: (state: State) => void; readonly onReload: () => void };

function StepForms({ intake, onState, onReload }: StepProps) {
  const onChange = (changed: IntakeState) => onState({ kind: 'open', intake: changed });
  // A split intake goes on to its review; any other outcome ends it here.
  const onFinished = (outcome: string) => {
    if (outcome === 'split') onReload();
    else onState({ kind: 'done', message: readCopy('COPY_INTAKE_SCAN_OUTCOME', { outcome }) });
  };
  if (intake.step === null) return null;
  if (intake.step === 'scan') return <MatchStep intake={intake} onChange={onChange} onFinished={onFinished} />;
  return (
    <div className="grid gap-3">
      <ReviewStep intake={intake} onChange={onChange} />
      {intake.step === 'attest' ? <AttestStep intake={intake} onChange={onChange} /> : null}
      {intake.step === 'file'
        ? <FileStep intakeID={intake.id} onClosed={(state) => onState({ kind: 'done', message: readCopy('COPY_STAFF_INTAKE_CLOSED', { state }) })} /> : null}
    </div>
  );
}

function PutBack({ intakeID, onState }: { readonly intakeID: string; readonly onState: (state: State) => void }) {
  const [busy, setBusy] = useState(false);
  const release = async () => {
    setBusy(true);
    const answer = await intakeAPI.release(intakeID);
    onState(answer.kind === 'ok' ? { kind: 'done', message: readCopy('COPY_INTAKE_PUT_BACK_DONE') } : { kind: 'error', code: answer.code });
  };
  return <Button tone="secondary" size="small" busy={busy} onClick={() => void release()}>{readCopy('COPY_INTAKE_PUT_BACK')}</Button>;
}

function ClaimedIntake({ intakeID }: { readonly intakeID: string }) {
  const [state, setState] = useState<State>({ kind: 'loading' });
  const reload = useCallback(() => void intakeAPI.read(intakeID).then((answer) => setState(toState(answer))), [intakeID]);
  useEffect(reload, [reload]);
  switch (state.kind) {
    case 'loading':
      return <p role="status">{readCopy('COPY_STAFF_LOADING')}</p>;
    case 'error':
      return <Notice tone="danger">{readCopy('COPY_INTAKE_ERROR', { code: state.code })}</Notice>;
    case 'done':
      return <p role="status">{state.message}</p>;
    case 'open':
      return (
        <div className="grid gap-3">
          <p>{readCopy('COPY_INTAKE_STATE', { state: state.intake.state, step: state.intake.step ?? '' })}</p>
          {state.intake.requests.map((request) => (
            <p key={request.request_id}>{readCopy('COPY_INTAKE_REQUEST', { request: request.request_id, missing: request.missing_pages })}</p>
          ))}
          <StepForms intake={state.intake} onState={setState} onReload={reload} />
          <PutBack intakeID={intakeID} onState={setState} />
        </div>
      );
  }
}

export function IntakeScreen() {
  const { id = '' } = useParams();
  return (
    <section className="grid gap-3">
      <h2 className="text-xl">{id}</h2>
      <ClaimedIntake key={id} intakeID={id} />
      <Link className="underline" to="/">{readCopy('COPY_STAFF_NAV_WORK')}</Link>
    </section>
  );
}
