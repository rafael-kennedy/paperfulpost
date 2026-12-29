// The review of each request an envelope brought: its pages beside our
// stamped ones and one answer, all signed or the problem. The answer is
// picked and then saved, so one click never ends a request. A request
// already answered can be opened again and given another answer.
import { useState } from 'react';
import { readCopy, type CopyKey } from '@/copy/copy-shared';
import { intakeAPI, type IntakeState } from '@/intake/intake-api-client';
import { REVIEW_ANSWERS, type CheckSheet, type ReviewBody } from '@/intake/intake-shared';
import { RequestReview } from '@/intake/request-review';
import { Button } from '@/ui/button';
import { CheckboxField, Field, SelectInput } from '@/ui/form-controls';
import { StaffError } from '@/web/staff-error';
import { useStaffAction } from '@/web/use-staff-action';

const ANSWER_COPY = {
  signed: 'COPY_INTAKE_ANSWER_SIGNED', blank_field: 'COPY_INTAKE_ANSWER_BLANK', content_mismatch: 'COPY_INTAKE_ANSWER_MISMATCH',
  unreadable: 'COPY_INTAKE_ANSWER_UNREADABLE', refused: 'COPY_INTAKE_ANSWER_REFUSED',
} as const satisfies Record<ReviewBody['answer'], CopyKey>;

type StepProps = { readonly intake: IntakeState; readonly onChange: (intake: IntakeState) => void };

function AnswerForm({ intake, sheet, onChange }: StepProps & { readonly sheet: CheckSheet }) {
  const [answer, setAnswer] = useState<ReviewBody['answer'] | ''>(sheet.answer ?? '');
  const [blank, setBlank] = useState<readonly number[]>(sheet.blank_fields);
  const { busy, error, run } = useStaffAction();
  const save = async () => {
    if (answer === '') return;
    const body: ReviewBody = { request_id: sheet.request_id, answer, blank_fields: answer === 'blank_field' ? [...blank] : [] };
    await run(async () => intakeAPI.review(intake.id, body), onChange);
  };
  return (
    <div className="grid gap-2">
      <Field label={readCopy('COPY_INTAKE_ANSWER')}>
        {({ id }) => (
          <SelectInput id={id} value={answer} onChange={(event) => setAnswer(REVIEW_ANSWERS.find((one) => one === event.target.value) ?? '')}>
            <option value="">{readCopy('COPY_STAFF_CHOOSE')}</option>
            {REVIEW_ANSWERS.map((one) => <option key={one} value={one}>{readCopy(ANSWER_COPY[one])}</option>)}
          </SelectInput>
        )}
      </Field>
      {answer === 'blank_field' ? sheet.fields.map(({ position, page }) => (
        <CheckboxField key={position} label={readCopy('COPY_INTAKE_BLANK_FIELD', { position, page })} checked={blank.includes(position)}
          onChange={(checked) => setBlank(checked ? [...blank, position] : blank.filter((one) => one !== position))} />
      )) : null}
      <Button busy={busy} disabled={answer === '' || (answer === 'blank_field' && blank.length === 0)} onClick={() => void save()}>{readCopy('COPY_INTAKE_SAVE_ANSWER')}</Button>
      <StaffError code={error} />
    </div>
  );
}

// Opened on asking once answered, since opening it views the documents.
function RequestAnswer({ intake, requestID, waiting, onChange }: StepProps & { readonly requestID: string; readonly waiting: boolean }) {
  const [open, setOpen] = useState(false);
  if (!waiting && !open) {
    return <Button tone="secondary" size="small" onClick={() => setOpen(true)}>{readCopy('COPY_INTAKE_CHANGE_ANSWER', { request: requestID })}</Button>;
  }
  const changed = (next: IntakeState) => {
    setOpen(false);
    onChange(next);
  };
  return <RequestReview intake={intake} requestID={requestID} footer={(sheet) => <AnswerForm intake={intake} sheet={sheet} onChange={changed} />} />;
}

export function ReviewStep({ intake, onChange }: StepProps) {
  const brought = intake.requests.filter((request) => !request.superseded && intake.pages.some((page) => page.request_id === request.request_id && !page.test_page && !page.duplicate));
  return (
    <div className="grid gap-3">
      {brought.map((request) => (
        <RequestAnswer key={request.request_id} intake={intake} requestID={request.request_id} onChange={onChange}
          waiting={request.status === 'processing' && request.status_detail === 'received'} />
      ))}
    </div>
  );
}
