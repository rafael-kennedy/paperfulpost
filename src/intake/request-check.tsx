// The verifier's check of each request waiting on it: every page beside
// our stamped page (matches or differs), every signature field on it, then
// accept or refuse. A result may be ticked again until the outcome.
import { useState } from 'react';
import { readCopy, type CopyKey } from '@/copy/copy-shared';
import { intakeAPI, type IntakeState } from '@/intake/intake-api-client';
import { CONTENT_RESULTS, FIELD_RESULTS } from '@/intake/intake-shared';
import { RequestReview, type SheetField, type SheetPage } from '@/intake/request-review';
import { Button } from '@/ui/button';
import { useStaffAction } from '@/web/use-staff-action';
import { StaffError } from '@/web/staff-error';
import type { StaffAnswer } from '@/web/staff-api';

export const CONTENT_COPY = { matches: 'COPY_INTAKE_CONTENT_MATCHES', differs: 'COPY_INTAKE_CONTENT_DIFFERS' } as const satisfies Record<(typeof CONTENT_RESULTS)[number], CopyKey>;
export const FIELD_COPY = {
  signed: 'COPY_INTAKE_FIELD_SIGNED', blank: 'COPY_INTAKE_FIELD_BLANK', unclear: 'COPY_INTAKE_FIELD_UNCLEAR', alternative_method: 'COPY_INTAKE_FIELD_ALTERNATIVE',
} as const satisfies Record<(typeof FIELD_RESULTS)[number], CopyKey>;

type TickProps<T extends string> = {
  readonly label: string;
  readonly unset: boolean;
  readonly results: readonly T[];
  readonly copy: Readonly<Record<T, CopyKey>>;
  readonly record: (result: T) => Promise<StaffAnswer<unknown>>;
  readonly onRecorded: () => Promise<void>;
};

// One result's buttons: shown until it is set, and again on asking.
function Tick<T extends string>({ label, unset, results, copy, record, onRecorded }: TickProps<T>) {
  const [again, setAgain] = useState(false);
  const { busy, error, run } = useStaffAction();
  const tick = async (result: T) => run(async () => record(result), () => {
    setAgain(false);
    void onRecorded();
  });
  return (
    <div className="flex flex-wrap items-center gap-2">
      <p>{label}</p>
      {unset || again ? results.map((result) => (
        <Button key={result} tone="secondary" size="small" busy={busy} onClick={() => void tick(result)}>{readCopy(copy[result])}</Button>
      )) : <Button tone="secondary" size="small" onClick={() => setAgain(true)}>{readCopy('COPY_STAFF_CHECK_AGAIN')}</Button>}
      <StaffError code={error} />
    </div>
  );
}

type StepProps = { readonly intake: IntakeState; readonly onChange: (intake: IntakeState) => void };

function RequestCheck({ intake, requestID, onChange }: StepProps & { readonly requestID: string }) {
  const { busy, error, run } = useStaffAction();
  const decide = async (outcome: 'signed' | 'refused') => run(async () => intakeAPI.recordOutcome(intake.id, { requestID, outcome }), onChange);
  const describe = (result: string | null, copy: Readonly<Record<string, CopyKey>>) => {
    const key = result === null ? undefined : copy[result];
    return readCopy(key ?? 'COPY_INTAKE_CHECK_UNSET');
  };
  const renderPage = (page: SheetPage, reload: () => Promise<void>) => (
    <Tick label={readCopy('COPY_INTAKE_CHECK_PAGE', { page: page.page, scan: page.scan_page, result: describe(page.content_result, CONTENT_COPY) })}
      unset={page.content_result === null} results={CONTENT_RESULTS} copy={CONTENT_COPY} onRecorded={reload}
      record={async (result) => intakeAPI.checkContent(intake.id, { requestID, scanPage: page.scan_page, result })} />
  );
  const renderField = (field: SheetField, reload: () => Promise<void>) => (
    <Tick label={readCopy('COPY_INTAKE_CHECK_FIELD', { position: field.position, page: field.page, result: describe(field.result, FIELD_COPY) })}
      unset={field.result === null} results={FIELD_RESULTS} copy={FIELD_COPY} onRecorded={reload}
      record={async (result) => intakeAPI.checkField(intake.id, { requestID, position: field.position, result })} />
  );
  return (
    <RequestReview intake={intake} requestID={requestID} renderPage={renderPage} renderField={renderField} footer={(
      <div className="grid gap-2">
        <div className="flex flex-wrap gap-3">
          <Button busy={busy} onClick={() => void decide('signed')}>{readCopy('COPY_INTAKE_ACCEPT')}</Button>
          <Button tone="secondary" busy={busy} onClick={() => void decide('refused')}>{readCopy('COPY_INTAKE_REFUSE')}</Button>
        </div>
        <StaffError code={error} />
      </div>
    )} />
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
