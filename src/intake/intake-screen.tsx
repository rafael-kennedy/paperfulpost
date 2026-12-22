// One claimed intake, at its next step. Finishing a scan, confirming a
// split or submitting a step gives the claim back.
import { useEffect, useState } from 'react';
import { Link, useParams } from 'react-router';
import { readCopy } from '@/copy/copy-shared';
import { AttestStep } from '@/intake/attest-step';
import { CorrectionPanel } from '@/intake/correction-panel';
import { FileStep } from '@/intake/file-step';
import { intakeAPI, type IntakeState } from '@/intake/intake-api-client';
import { MatchStep } from '@/intake/match-step';
import { CheckStep } from '@/intake/request-check';
import { SplitReviewStep } from '@/intake/split-review-step';
import type { StaffRole } from '@/staff/staff-shared';
import { Button } from '@/ui/button';
import { Notice } from '@/ui/notice';

type State =
  | { readonly kind: 'loading' }
  | { readonly kind: 'open'; readonly intake: IntakeState }
  | { readonly kind: 'finished'; readonly outcome: string }
  | { readonly kind: 'submitted'; readonly step: string | null }
  | { readonly kind: 'closed'; readonly intakeState: string }
  | { readonly kind: 'error'; readonly code: string };

type StepProps = { readonly intake: IntakeState; readonly onState: (state: State) => void };

function SubmitStep({ intake, onState }: StepProps) {
  const [busy, setBusy] = useState(false);
  const submit = async () => {
    setBusy(true);
    const answer = await intakeAPI.submit(intake.id);
    onState(answer.kind === 'ok' ? { kind: 'submitted', step: answer.value.step } : { kind: 'error', code: answer.code });
    setBusy(false);
  };
  return <Button tone="secondary" busy={busy} onClick={() => void submit()}>{readCopy('COPY_INTAKE_SUBMIT')}</Button>;
}

function StepForm({ intake, onState }: StepProps) {
  const onChange = (changed: IntakeState) => onState({ kind: 'open', intake: changed });
  const onFinished = (outcome: string) => onState({ kind: 'finished', outcome });
  switch (intake.step) {
    case 'scan':
      return <MatchStep intake={intake} onChange={onChange} onFinished={onFinished} />;
    case 'split_review':
      return <SplitReviewStep intake={intake} onSplit={onFinished} />;
    case 'check':
      return (
        <div className="grid gap-3">
          <CheckStep intake={intake} onChange={onChange} />
          <SubmitStep intake={intake} onState={onState} />
        </div>
      );
    case 'attest':
      return (
        <div className="grid gap-3">
          <AttestStep intake={intake} onChange={onChange} />
          <SubmitStep intake={intake} onState={onState} />
        </div>
      );
    case 'file':
      return (
        <div className="grid gap-3">
          <FileStep intakeID={intake.id} onClosed={(intakeState) => onState({ kind: 'closed', intakeState })} />
          <SubmitStep intake={intake} onState={onState} />
        </div>
      );
    case null:
      return null;
  }
}

function Finished({ intakeID, outcome, onState }: { readonly intakeID: string; readonly outcome: string; readonly onState: (state: State) => void }) {
  const claim = async () => {
    const answer = await intakeAPI.claim(intakeID);
    onState(answer.kind === 'ok' ? { kind: 'open', intake: answer.value } : { kind: 'error', code: answer.code });
  };
  return (
    <div className="grid gap-3">
      <p role="status">{readCopy('COPY_INTAKE_SCAN_OUTCOME', { outcome })}</p>
      {outcome === 'unmatched' ? null : <Button onClick={() => void claim()}>{readCopy('COPY_INTAKE_CLAIM')}</Button>}
    </div>
  );
}

// Corrections are offered once a claimed intake is past its scan.
function Corrections({ intake, roles, onState }: StepProps & { readonly roles: readonly StaffRole[] }) {
  if (!roles.includes('verifier') || intake.step === 'scan' || intake.step === 'split_review' || intake.step === null) return null;
  return <CorrectionPanel intake={intake} onChange={(changed) => onState({ kind: 'open', intake: changed })} />;
}

function ClaimedIntake({ intakeID, roles }: { readonly intakeID: string; readonly roles: readonly StaffRole[] }) {
  const [state, setState] = useState<State>({ kind: 'loading' });
  useEffect(() => {
    void intakeAPI.read(intakeID).then((answer) => setState(answer.kind === 'ok' ? { kind: 'open', intake: answer.value } : { kind: 'error', code: answer.code }));
  }, [intakeID]);
  switch (state.kind) {
    case 'loading':
      return <p role="status">{readCopy('COPY_STAFF_LOADING')}</p>;
    case 'error':
      return <Notice tone="danger">{readCopy('COPY_INTAKE_ERROR', { code: state.code })}</Notice>;
    case 'finished':
      return <Finished intakeID={intakeID} outcome={state.outcome} onState={setState} />;
    case 'closed':
      return <p role="status">{readCopy('COPY_STAFF_INTAKE_CLOSED', { state: state.intakeState })}</p>;
    case 'submitted':
      return <p role="status">{readCopy('COPY_INTAKE_SUBMITTED', { step: state.step ?? '' })}</p>;
    case 'open':
      return (
        <div className="grid gap-3">
          <p>{readCopy('COPY_INTAKE_STATE', { state: state.intake.state, step: state.intake.step ?? '' })}</p>
          {state.intake.requests.map((request) => (
            <p key={request.request_id}>{readCopy('COPY_INTAKE_REQUEST', { request: request.request_id, missing: request.missing_pages })}</p>
          ))}
          <StepForm intake={state.intake} onState={setState} />
          <Corrections intake={state.intake} roles={roles} onState={setState} />
        </div>
      );
  }
}

export function IntakeScreen({ roles }: { readonly roles: readonly StaffRole[] }) {
  const { id = '' } = useParams();
  return (
    <section className="grid gap-3">
      <h2 className="text-xl">{id}</h2>
      <ClaimedIntake key={id} intakeID={id} roles={roles} />
      <Link className="underline" to="/">{readCopy('COPY_STAFF_NAV_WORK')}</Link>
    </section>
  );
}
