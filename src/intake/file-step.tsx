// The custodian's file step: each request's paper from this envelope goes
// into a numbered sleeve or, when nothing keeps it, into the shredder
// before a witness. The intake closes once nothing is left.
import { useState } from 'react';
import { readCopy } from '@/copy/copy-shared';
import { fileSheetItemSchema, type FileSheetItem } from '@/originals/originals-shared';
import { Button } from '@/ui/button';
import { Field, TextInput } from '@/ui/form-controls';
import { ConfirmButton } from '@/web/confirm-button';
import { staffAPI } from '@/web/staff-api';
import { StaffError } from '@/web/staff-error';
import { useStaffAction, useStaffRead } from '@/web/use-staff-action';
import { z } from 'zod';

const sheetSchema = z.object({ data: z.array(fileSheetItemSchema) });
const disposedSchema = z.object({ intake_state: z.string().nullable() });

type RowProps = { readonly intakeID: string; readonly row: FileSheetItem; readonly onDisposed: (intakeState: string | null) => void };

function FileRow({ intakeID, row, onDisposed }: RowProps) {
  const [sleeve, setSleeve] = useState(row.sleeve ?? '');
  const [witness, setWitness] = useState('');
  const { busy, error, run } = useStaffAction();
  const dispose = async (action: 'file' | 'shred', body: Readonly<Record<string, string>>) =>
    run(async () => staffAPI.post({ path: `/intakes/${intakeID}/${action}`, body: { request_id: row.request_id, ...body } }, disposedSchema),
      (done) => onDisposed(done.intake_state));
  return (
    <div className="grid gap-2 border-t border-rule pt-2" data-request={row.request_id}>
      <p className="font-medium">{readCopy('COPY_STAFF_FILE_ROW', { request: row.request_id, status: row.status, disposition: row.disposition })}</p>
      {row.legal_hold ? <p>{readCopy('COPY_STAFF_LEGAL_HOLD')}</p> : null}
      {row.to_dispose ? (
        <>
          <Field label={readCopy('COPY_STAFF_SLEEVE')}>{({ id }) => <TextInput id={id} value={sleeve} onChange={(event) => setSleeve(event.target.value)} />}</Field>
          <Button size="small" busy={busy} disabled={sleeve.trim() === ''} onClick={() => void dispose('file', { sleeve: sleeve.trim() })}>{readCopy('COPY_STAFF_FILE_IN_SLEEVE')}</Button>
        </>
      ) : <p>{readCopy('COPY_STAFF_FILED', { sleeve: row.sleeve ?? '' })}</p>}
      {row.to_dispose && row.may_shred ? (
        <>
          <Field label={readCopy('COPY_STAFF_WITNESS')}>{({ id }) => <TextInput id={id} value={witness} onChange={(event) => setWitness(event.target.value)} />}</Field>
          {witness.trim() === '' ? null : <ConfirmButton label="COPY_STAFF_SHRED" confirm="COPY_STAFF_SHRED_CONFIRM" busy={busy} onConfirm={() => void dispose('shred', { witness_id: witness.trim() })} />}
        </>
      ) : null}
      <StaffError code={error} />
    </div>
  );
}

export function FileStep({ intakeID, onClosed }: { readonly intakeID: string; readonly onClosed: (intakeState: string) => void }) {
  const { answer, reload } = useStaffRead(`/intakes/${intakeID}/file_sheet`, sheetSchema);
  const disposed = (intakeState: string | null) => {
    if (intakeState === null) void reload();
    else onClosed(intakeState);
  };
  if (answer === null) return <p>{readCopy('COPY_STAFF_LOADING')}</p>;
  if (answer.kind === 'error') return <StaffError code={answer.code} />;
  return (
    <div className="grid gap-3">
      {answer.value.data.map((row) => <FileRow key={row.request_id} intakeID={intakeID} row={row} onDisposed={disposed} />)}
    </div>
  );
}
