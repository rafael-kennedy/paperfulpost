// The attester's look at each request waiting on the attestation it
// ordered: the pages, the fixed checklist on the original, and one of
// three findings.
import { useState } from 'react';
import { readCopy, type CopyKey } from '@/copy/copy-shared';
import { intakeAPI, type IntakeState } from '@/intake/intake-api-client';
import { ATTESTATION_FINDINGS, type AttestBody } from '@/intake/intake-shared';
import { RequestReview } from '@/intake/request-review';
import { Button } from '@/ui/button';
import { CheckboxField, Field, SelectInput } from '@/ui/form-controls';
import { StaffError } from '@/web/staff-error';
import { useStaffAction } from '@/web/use-staff-action';

const CHECKLIST = [
  { key: 'pen_impression', label: 'COPY_STAFF_ATTEST_PEN_IMPRESSION' },
  { key: 'surface_ink', label: 'COPY_STAFF_ATTEST_SURFACE_INK' },
  { key: 'varying_pressure', label: 'COPY_STAFF_ATTEST_PRESSURE' },
  { key: 'no_toner_sheen', label: 'COPY_STAFF_ATTEST_NO_TONER' },
] as const satisfies readonly { key: keyof AttestBody['checklist']; label: CopyKey }[];

const FINDING_COPY = {
  no_sign_of_printing: 'COPY_STAFF_ATTEST_NOT_PRINTED', printed: 'COPY_STAFF_ATTEST_PRINTED', alternative_method: 'COPY_INTAKE_FIELD_ALTERNATIVE',
} as const satisfies Record<(typeof ATTESTATION_FINDINGS)[number], CopyKey>;

type StepProps = { readonly intake: IntakeState; readonly onChange: (intake: IntakeState) => void };

type Checklist = Readonly<Record<keyof AttestBody['checklist'], boolean>>;
const UNCHECKED: Checklist = { pen_impression: false, surface_ink: false, varying_pressure: false, no_toner_sheen: false, examined_original: false };

// The finding is chosen, never defaulted, and only for an examined
// original.
function AttestationForm({ intake, requestID, onChange }: StepProps & { readonly requestID: string }) {
  const [checked, setChecked] = useState(UNCHECKED);
  const [finding, setFinding] = useState<AttestBody['outcome'] | ''>('');
  const { busy, error, run } = useStaffAction();
  const record = async () => {
    if (finding === '') return;
    const body: AttestBody = { request_id: requestID, checklist: { ...checked, examined_original: true }, outcome: finding };
    await run(async () => intakeAPI.attest(intake.id, body), onChange);
  };
  return (
    <div className="grid gap-2">
      <CheckboxField label={readCopy('COPY_STAFF_ATTEST_EXAMINED')} checked={checked.examined_original}
        onChange={(value) => setChecked({ ...checked, examined_original: value })} />
      {CHECKLIST.map(({ key, label }) => (
        <CheckboxField key={key} label={readCopy(label)} checked={checked[key]} onChange={(value) => setChecked({ ...checked, [key]: value })} />
      ))}
      <Field label={readCopy('COPY_STAFF_ATTEST_FINDING')}>
        {({ id }) => (
          <SelectInput id={id} value={finding} onChange={(event) => setFinding(ATTESTATION_FINDINGS.find((one) => one === event.target.value) ?? '')}>
            <option value="">{readCopy('COPY_STAFF_CHOOSE')}</option>
            {ATTESTATION_FINDINGS.map((one) => <option key={one} value={one}>{readCopy(FINDING_COPY[one])}</option>)}
          </SelectInput>
        )}
      </Field>
      <Button busy={busy} disabled={finding === '' || !checked.examined_original} onClick={() => void record()}>{readCopy('COPY_STAFF_ATTEST_RECORD')}</Button>
      <StaffError code={error} />
    </div>
  );
}

export function AttestStep({ intake, onChange }: StepProps) {
  const waiting = intake.requests.filter((request) => request.status === 'processing' && request.status_detail === 'attesting');
  return (
    <div className="grid gap-3">
      {waiting.map((request) => (
        <RequestReview key={request.request_id} intake={intake} requestID={request.request_id}
          footer={<AttestationForm intake={intake} requestID={request.request_id} onChange={onChange} />} />
      ))}
    </div>
  );
}
