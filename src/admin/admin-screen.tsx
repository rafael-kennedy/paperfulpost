// The admin's screen: staff roles, suspension with a reason code, a staff
// cancel and legal hold on one request, re-opening an intake for a
// correction, the refunds owed by hand and test accounts.
import { useState } from 'react';
import { z } from 'zod';
import {
  refundOwedItemSchema, STAFF_CANCEL_DETAILS, SUSPENSION_REASON_CODES, testAccountSchema,
} from '@/admin/admin-shared';
import { StaffRolesSection } from '@/admin/staff-roles-section';
import { readCopy } from '@/copy/copy-shared';
import { Button } from '@/ui/button';
import { DataTable } from '@/ui/data-table';
import { Field, SelectInput, TextInput } from '@/ui/form-controls';
import { Notice } from '@/ui/notice';
import { ConfirmButton } from '@/web/confirm-button';
import { formatCents } from '@/web/format-values';
import { staffAPI, type StaffAnswer } from '@/web/staff-api';
import { StaffError } from '@/web/staff-error';
import { useStaffAction, useStaffRead } from '@/web/use-staff-action';

const changedSchema = z.object({ changed: z.boolean() });
const canceledSchema = z.object({ canceled: z.boolean() });
const reopenedSchema = z.object({ reopened: z.boolean() });
const refundsSchema = z.object({ data: z.array(refundOwedItemSchema) });

// The outcome of the last action: done, nothing to change, or its error.
function useOutcome() {
  const [done, setDone] = useState<boolean | null>(null);
  const { busy, error, run } = useStaffAction();
  const act = async <T,>(call: () => Promise<StaffAnswer<T>>, changed: (value: T) => boolean) => {
    setDone(null);
    await run(call, (value) => setDone(changed(value)));
  };
  const outcome = (
    <>
      <StaffError code={error} />
      {done === null || error !== null ? null : <Notice tone="success">{readCopy(done ? 'COPY_STAFF_DONE' : 'COPY_STAFF_UNCHANGED')}</Notice>}
    </>
  );
  return { busy, act, outcome };
}

function TextField({ label, value, onChange }: { readonly label: string; readonly value: string; readonly onChange: (value: string) => void }) {
  return <Field label={label}>{({ id }) => <TextInput id={id} autoComplete="off" value={value} onChange={(event) => onChange(event.target.value)} />}</Field>;
}

type CodeProps<T extends string> = { readonly label: string; readonly codes: readonly T[]; readonly value: T; readonly onChange: (value: T) => void };

function CodeField<T extends string>({ label, codes, value, onChange }: CodeProps<T>) {
  return (
    <Field label={label}>
      {({ id }) => (
        <SelectInput id={id} value={value} onChange={(event) => onChange(codes.find((code) => code === event.target.value) ?? value)}>
          {codes.map((code) => <option key={code} value={code}>{code}</option>)}
        </SelectInput>
      )}
    </Field>
  );
}

function SuspensionSection() {
  const [account, setAccount] = useState('');
  const [reason, setReason] = useState<(typeof SUSPENSION_REASON_CODES)[number]>('abuse');
  const { busy, act, outcome } = useOutcome();
  const account_id = account.trim();
  const send = async (path: string, body: Readonly<Record<string, string>>) => act(async () => staffAPI.post({ path, body }, changedSchema), (answer) => answer.changed);
  return (
    <section className="grid gap-2">
      <h3 className="text-lg">{readCopy('COPY_STAFF_ADMIN_SUSPENSION')}</h3>
      <TextField label={readCopy('COPY_STAFF_ACCOUNT_ID')} value={account} onChange={setAccount} />
      <CodeField label={readCopy('COPY_STAFF_REASON')} codes={SUSPENSION_REASON_CODES} value={reason} onChange={setReason} />
      <div className="flex flex-wrap gap-2">
        <Button tone="danger" size="small" busy={busy} disabled={account_id === ''} onClick={() => void send('/admin/accounts/suspend', { account_id, reason_code: reason })}>{readCopy('COPY_STAFF_SUSPEND')}</Button>
        <Button tone="secondary" size="small" busy={busy} disabled={account_id === ''} onClick={() => void send('/admin/accounts/unsuspend', { account_id })}>{readCopy('COPY_STAFF_UNSUSPEND')}</Button>
      </div>
      {outcome}
    </section>
  );
}

function RequestSection() {
  const [request, setRequest] = useState('');
  const [detail, setDetail] = useState<(typeof STAFF_CANCEL_DETAILS)[number]>('by_staff');
  const { busy, act, outcome } = useOutcome();
  const path = `/admin/requests/${encodeURIComponent(request.trim())}`;
  const empty = request.trim() === '';
  const hold = async (held: boolean) => act(async () => staffAPI.post({ path: `${path}/legal_hold`, body: { hold: held } }, changedSchema), (answer) => answer.changed);
  const cancel = async () => act(async () => staffAPI.post({ path: `${path}/cancel`, body: { status_detail: detail } }, canceledSchema), (answer) => answer.canceled);
  return (
    <section className="grid gap-2">
      <h3 className="text-lg">{readCopy('COPY_STAFF_ADMIN_REQUEST')}</h3>
      <TextField label={readCopy('COPY_STAFF_REQUEST_ID')} value={request} onChange={setRequest} />
      <CodeField label={readCopy('COPY_STAFF_CANCEL_AS')} codes={STAFF_CANCEL_DETAILS} value={detail} onChange={setDetail} />
      {empty ? null : (
        <div className="flex flex-wrap gap-2">
          <ConfirmButton label="COPY_STAFF_CANCEL_REQUEST" confirm="COPY_STAFF_CANCEL_CONFIRM" busy={busy} onConfirm={() => void cancel()} />
          <Button tone="secondary" size="small" busy={busy} onClick={() => void hold(true)}>{readCopy('COPY_STAFF_SET_HOLD')}</Button>
          <Button tone="secondary" size="small" busy={busy} onClick={() => void hold(false)}>{readCopy('COPY_STAFF_RELEASE_HOLD')}</Button>
        </div>
      )}
      {outcome}
    </section>
  );
}

function ReopenSection() {
  const [intake, setIntake] = useState('');
  const [verifier, setVerifier] = useState('');
  const { busy, act, outcome } = useOutcome();
  const reopen = async () => act(async () => staffAPI.post(
    { path: `/intakes/${encodeURIComponent(intake.trim())}/reopen`, body: { staff_id: verifier.trim() } }, reopenedSchema), (answer) => answer.reopened);
  return (
    <section className="grid gap-2">
      <h3 className="text-lg">{readCopy('COPY_STAFF_ADMIN_REOPEN')}</h3>
      <TextField label={readCopy('COPY_STAFF_COLUMN_INTAKE')} value={intake} onChange={setIntake} />
      <TextField label={readCopy('COPY_STAFF_VERIFIER_ID')} value={verifier} onChange={setVerifier} />
      <Button tone="secondary" size="small" busy={busy} disabled={intake.trim() === '' || verifier.trim() === ''} onClick={() => void reopen()}>{readCopy('COPY_STAFF_REOPEN')}</Button>
      {outcome}
    </section>
  );
}

function RefundsSection() {
  const { answer } = useStaffRead('/admin/refunds_owed', refundsSchema);
  const rows = answer?.kind === 'ok' ? answer.value.data.map((refund) => ({
    id: refund.entry_id,
    cells: [refund.account_id, formatCents(refund.amount_cents), refund.top_up_id ?? '', refund.refund_id ?? '', refund.created],
  })) : [];
  return (
    <section className="grid gap-2">
      <h3 className="text-lg">{readCopy('COPY_STAFF_ADMIN_REFUNDS')}</h3>
      {answer?.kind === 'error' ? <StaffError code={answer.code} /> : null}
      {answer?.kind === 'ok' && rows.length === 0 ? <p>{readCopy('COPY_STAFF_WORK_EMPTY')}</p> : null}
      {rows.length === 0 ? null : (
        <DataTable label={readCopy('COPY_STAFF_ADMIN_REFUNDS')} rows={rows} columns={[
          readCopy('COPY_STAFF_ACCOUNT_ID'), readCopy('COPY_STAFF_COLUMN_AMOUNT'), readCopy('COPY_STAFF_COLUMN_TOP_UP'),
          readCopy('COPY_STAFF_COLUMN_REFUND'), readCopy('COPY_STAFF_COLUMN_DUE'),
        ]} />
      )}
    </section>
  );
}

// The key is in this one answer and is gone when the screen is left.
function TestAccountSection() {
  const [name, setName] = useState('');
  const [created, setCreated] = useState<z.infer<typeof testAccountSchema> | null>(null);
  const { busy, error, run } = useStaffAction();
  const create = async () => run(async () => staffAPI.post({ path: '/admin/test_accounts', body: { name: name.trim() } }, testAccountSchema), setCreated);
  return (
    <section className="grid gap-2">
      <h3 className="text-lg">{readCopy('COPY_STAFF_ADMIN_TEST_ACCOUNT')}</h3>
      <TextField label={readCopy('COPY_STAFF_ACCOUNT_NAME')} value={name} onChange={setName} />
      <Button size="small" busy={busy} disabled={name.trim() === ''} onClick={() => void create()}>{readCopy('COPY_STAFF_CREATE_TEST_ACCOUNT')}</Button>
      <StaffError code={error} />
      {created === null ? null : (
        <Notice tone="success" title={readCopy('COPY_STAFF_KEY_ONCE', { account: created.account_id })}>
          <code className="break-all" data-testid="revealed-secret">{created.api_key}</code>
        </Notice>
      )}
    </section>
  );
}

export function AdminScreen() {
  return (
    <section className="grid gap-6">
      <h2 className="text-xl">{readCopy('COPY_STAFF_NAV_ADMIN')}</h2>
      <StaffRolesSection />
      <SuspensionSection />
      <RequestSection />
      <ReopenSection />
      <RefundsSection />
      <TestAccountSection />
    </section>
  );
}
