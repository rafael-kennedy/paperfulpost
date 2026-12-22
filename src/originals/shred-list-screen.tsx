// The custodian's shred list, computed by the database when the screen
// opens: held originals whose time has come, test pages, duplicates and
// old unmatched mail. Each is shredded before a witness.
import { useState } from 'react';
import { z } from 'zod';
import { readCopy } from '@/copy/copy-shared';
import { shredListItemSchema, type ShredListItem } from '@/originals/originals-shared';
import { DataTable } from '@/ui/data-table';
import { Field, TextInput } from '@/ui/form-controls';
import { ConfirmButton } from '@/web/confirm-button';
import { staffAPI } from '@/web/staff-api';
import { StaffError } from '@/web/staff-error';
import { useStaffAction, useStaffRead } from '@/web/use-staff-action';

const listSchema = z.object({ data: z.array(shredListItemSchema) });
const shreddedSchema = z.object({ shredded: z.boolean() });

function buildShredCall(listed: ShredListItem, witness: string) {
  const witness_id = witness.trim();
  switch (listed.kind) {
    case 'original': return { path: '/originals/shred', body: { request_id: listed.request_id, witness_id } };
    case 'page': return { path: '/originals/shred_page', body: { intake_id: listed.intake_id, scan_page: listed.scan_page, witness_id } };
    case 'unmatched': return { path: '/originals/shred_unmatched', body: { intake_id: listed.intake_id, witness_id } };
  }
}

export function ShredListScreen() {
  const { answer, reload } = useStaffRead('/originals/shred_list', listSchema);
  const [witness, setWitness] = useState('');
  const { busy, error, run } = useStaffAction();
  const shred = async (listed: ShredListItem) => run(async () => staffAPI.post(buildShredCall(listed, witness), shreddedSchema), () => void reload());
  const columns = [
    readCopy('COPY_STAFF_COLUMN_PAPER'), readCopy('COPY_STAFF_COLUMN_WHY'), readCopy('COPY_STAFF_COLUMN_SLEEVE'), readCopy('COPY_STAFF_COLUMN_DUE'),
    readCopy('COPY_STAFF_COLUMN_ACTIONS'),
  ];
  const rows = answer?.kind === 'ok' ? answer.value.data.map((listed) => {
    const paper = listed.request_id ?? listed.intake_id ?? '';
    const id = `${listed.kind}:${paper}:${String(listed.scan_page)}`;
    return {
      id,
      cells: [
        listed.scan_page === null ? paper : readCopy('COPY_STAFF_PAPER_PAGE', { paper, scan: listed.scan_page }), listed.reason, listed.sleeve ?? '', listed.due,
        witness.trim() === '' ? null : <ConfirmButton key="shred" label="COPY_STAFF_SHRED" confirm="COPY_STAFF_SHRED_CONFIRM" busy={busy} onConfirm={() => void shred(listed)} />,
      ],
    };
  }) : [];
  return (
    <section className="grid gap-3">
      <h2 className="text-xl">{readCopy('COPY_STAFF_NAV_SHRED')}</h2>
      <Field label={readCopy('COPY_STAFF_WITNESS')}>{({ id }) => <TextInput id={id} value={witness} onChange={(event) => setWitness(event.target.value)} />}</Field>
      <StaffError code={answer?.kind === 'error' ? answer.code : error} />
      {answer?.kind === 'ok' && rows.length === 0 ? <p>{readCopy('COPY_STAFF_WORK_EMPTY')}</p> : null}
      {rows.length === 0 ? null : <DataTable label={readCopy('COPY_STAFF_NAV_SHRED')} columns={columns} rows={rows} />}
    </section>
  );
}
