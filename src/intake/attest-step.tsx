// The look at the ink of each request that ordered it: the pages and one
// finding on the original paper, picked and then saved.
import { useState } from 'react';
import { readCopy, type CopyKey } from '@/copy/copy-shared';
import { intakeAPI, type IntakeState } from '@/intake/intake-api-client';
import { ATTESTATION_FINDINGS, type AttestBody } from '@/intake/intake-shared';
import { RequestReview } from '@/intake/request-review';
import { Button } from '@/ui/button';
import { Field, SelectInput } from '@/ui/form-controls';
import { StaffError } from '@/web/staff-error';
import { useStaffAction } from '@/web/use-staff-action';

const FINDING_COPY = {
  no_sign_of_printing: 'COPY_STAFF_ATTEST_NOT_PRINTED', printed: 'COPY_STAFF_ATTEST_PRINTED', alternative_method: 'COPY_STAFF_ATTEST_ALTERNATIVE',
} as const satisfies Record<AttestBody['outcome'], CopyKey>;

type StepProps = { readonly intake: IntakeState; readonly onChange: (intake: IntakeState) => void };

function AttestationForm({ intake, requestID, onChange }: StepProps & { readonly requestID: string }) {
  const [finding, setFinding] = useState<AttestBody['outcome'] | ''>('');
  const { busy, error, run } = useStaffAction();
  const record = async () => {
    if (finding !== '') await run(async () => intakeAPI.attest(intake.id, { request_id: requestID, outcome: finding }), onChange);
  };
  return (
    <div className="grid gap-2">
      <Field label={readCopy('COPY_STAFF_ATTEST_FINDING')}>
        {({ id }) => (
          <SelectInput id={id} value={finding} onChange={(event) => setFinding(ATTESTATION_FINDINGS.find((one) => one === event.target.value) ?? '')}>
            <option value="">{readCopy('COPY_STAFF_CHOOSE')}</option>
            {ATTESTATION_FINDINGS.map((one) => <option key={one} value={one}>{readCopy(FINDING_COPY[one])}</option>)}
          </SelectInput>
        )}
      </Field>
      <Button busy={busy} disabled={finding === ''} onClick={() => void record()}>{readCopy('COPY_STAFF_ATTEST_RECORD')}</Button>
      <StaffError code={error} />
    </div>
  );
}

export function AttestStep({ intake, onChange }: StepProps) {
  const waiting = intake.requests.filter((request) => !request.superseded && request.status === 'processing' && request.status_detail === 'attesting');
  return (
    <div className="grid gap-3">
      {waiting.map((request) => (
        <RequestReview key={request.request_id} intake={intake} requestID={request.request_id}
          footer={() => <AttestationForm intake={intake} requestID={request.request_id} onChange={onChange} />} />
      ))}
    </div>
  );
}
