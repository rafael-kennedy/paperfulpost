// Corrections of a check already decided, by a verifier holding the intake
// (before submitting it, or after an admin re-opens it). A wrong result is
// never edited away: the correction names the entry it corrects, the new
// value and a reason code.
import { useState } from 'react';
import { readCopy, type CopyKey } from '@/copy/copy-shared';
import { intakeAPI, type IntakeState } from '@/intake/intake-api-client';
import { CONTENT_RESULTS, CORRECTION_REASONS, FIELD_RESULTS, type CorrectionBody } from '@/intake/intake-shared';
import { CONTENT_COPY, FIELD_COPY } from '@/intake/request-check';
import { RequestReview, type SheetField, type SheetPage } from '@/intake/request-review';
import { Button } from '@/ui/button';
import { Field, SelectInput } from '@/ui/form-controls';
import { StaffError } from '@/web/staff-error';
import { useStaffAction } from '@/web/use-staff-action';

const REASON_COPY = {
  miskeyed: 'COPY_STAFF_REASON_MISKEYED', wrong_page_match: 'COPY_STAFF_REASON_PAGE_MATCH', wrong_field_result: 'COPY_STAFF_REASON_FIELD_RESULT',
  wrong_postmark: 'COPY_STAFF_REASON_POSTMARK', other: 'COPY_STAFF_POSTAGE_OTHER',
} as const satisfies Record<(typeof CORRECTION_REASONS)[number], CopyKey>;

type FormProps<T extends string> = {
  readonly label: string;
  readonly current: T;
  readonly results: readonly T[];
  readonly copy: Readonly<Record<T, CopyKey>>;
  readonly send: (value: T, reason: CorrectionBody['reason']) => Promise<void>;
};

function CorrectionForm<T extends string>({ label, current, results, copy, send }: FormProps<T>) {
  const [value, setValue] = useState('');
  const [reason, setReason] = useState('');
  const chosen = results.find((result) => result === value);
  const code = CORRECTION_REASONS.find((one) => one === reason);
  return (
    <div className="flex flex-wrap items-end gap-2">
      <p>{label}</p>
      <Field label={readCopy('COPY_STAFF_NEW_VALUE')}>
        {({ id }) => (
          <SelectInput id={id} value={value} onChange={(event) => setValue(event.target.value)}>
            <option value="">{readCopy('COPY_STAFF_CHOOSE')}</option>
            {results.filter((result) => result !== current).map((result) => <option key={result} value={result}>{readCopy(copy[result])}</option>)}
          </SelectInput>
        )}
      </Field>
      <Field label={readCopy('COPY_STAFF_REASON')}>
        {({ id }) => (
          <SelectInput id={id} value={reason} onChange={(event) => setReason(event.target.value)}>
            <option value="">{readCopy('COPY_STAFF_CHOOSE')}</option>
            {CORRECTION_REASONS.map((one) => <option key={one} value={one}>{readCopy(REASON_COPY[one])}</option>)}
          </SelectInput>
        )}
      </Field>
      <Button tone="secondary" size="small" disabled={chosen === undefined || code === undefined}
        onClick={() => { if (chosen !== undefined && code !== undefined) void send(chosen, code); }}>{readCopy('COPY_STAFF_RECORD_CORRECTION')}</Button>
    </div>
  );
}

type PanelProps = { readonly intake: IntakeState; readonly onChange: (intake: IntakeState) => void };

function RequestCorrection({ intake, requestID, onChange }: PanelProps & { readonly requestID: string }) {
  const { error, run } = useStaffAction();
  // A correction may move the request, so the intake is read again too.
  const correct = async (body: Omit<CorrectionBody, 'request_id'>, reload: () => Promise<void>) =>
    run(async () => intakeAPI.correct(intake.id, { ...body, request_id: requestID }), () => {
      void reload();
      void intakeAPI.read(intake.id).then((answer) => { if (answer.kind === 'ok') onChange(answer.value); });
    });
  const renderPage = (page: SheetPage, reload: () => Promise<void>) => {
    const { seq, content_result: current } = page;
    if (seq === null || current === null) return null;
    return (
      <CorrectionForm key={seq} label={readCopy('COPY_INTAKE_CHECK_PAGE', { page: page.page, scan: page.scan_page, result: readCopy(CONTENT_COPY[current]) })}
        current={current} results={CONTENT_RESULTS} copy={CONTENT_COPY}
        send={async (value, reason) => correct({ seq, reason, correction: { field: 'content_result', scan_page: page.scan_page, value } }, reload)} />
    );
  };
  const renderField = (field: SheetField, reload: () => Promise<void>) => {
    const { seq, result: current } = field;
    if (seq === null || current === null) return null;
    return (
      <CorrectionForm key={seq} label={readCopy('COPY_INTAKE_CHECK_FIELD', { position: field.position, page: field.page, result: readCopy(FIELD_COPY[current]) })}
        current={current} results={FIELD_RESULTS} copy={FIELD_COPY}
        send={async (value, reason) => correct({ seq, reason, correction: { field: 'field_result', position: field.position, value } }, reload)} />
    );
  };
  return <RequestReview intake={intake} requestID={requestID} renderPage={renderPage} renderField={renderField} footer={<StaffError code={error} />} />;
}

// Opened on asking, since opening it views the documents.
export function CorrectionPanel({ intake, onChange }: PanelProps) {
  const [open, setOpen] = useState<string | null>(null);
  const decided = intake.requests.filter((request) => request.derived_scan !== null && !(request.status === 'processing' && request.status_detail === 'received'));
  if (decided.length === 0) return null;
  return (
    <div className="grid gap-3">
      {decided.map((request) => (open === request.request_id
        ? <RequestCorrection key={request.request_id} intake={intake} requestID={request.request_id} onChange={onChange} />
        : <Button key={request.request_id} tone="secondary" size="small" onClick={() => setOpen(request.request_id)}>{readCopy('COPY_STAFF_CORRECT_CHECKS', { request: request.request_id })}</Button>
      ))}
    </div>
  );
}
