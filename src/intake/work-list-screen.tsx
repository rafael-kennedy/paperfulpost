// The work list: every open envelope by intake ID, next step and age, with
// no document or signer data. Claiming one opens it; a staff member holds
// one at a time, and an admin can release someone else's.
import { useCallback, useEffect, useState } from 'react';
import { Link, useNavigate } from 'react-router';
import { readCopy, type CopyKey } from '@/copy/copy-shared';
import { intakeAPI } from '@/intake/intake-api-client';
import { STEP_ROLES, type INTAKE_STEPS, type WorkItem } from '@/intake/intake-shared';
import type { StaffRole } from '@/staff/staff-shared';
import { Button } from '@/ui/button';
import { DataTable } from '@/ui/data-table';
import { Notice } from '@/ui/notice';

const STEP_COPY = {
  scan: 'COPY_STAFF_STEP_SCAN', split_review: 'COPY_STAFF_STEP_SPLIT_REVIEW', check: 'COPY_STAFF_STEP_CHECK',
  attest: 'COPY_STAFF_STEP_ATTEST', file: 'COPY_STAFF_STEP_FILE',
} as const satisfies Record<(typeof INTAKE_STEPS)[number], CopyKey>;

const MINUTE_MS = 60_000;

function describeAge(created: string, now: number): string {
  const minutes = Math.max(0, Math.floor((now - Date.parse(created)) / MINUTE_MS));
  if (minutes < 60) return readCopy('COPY_STAFF_AGE_MINUTES', { count: minutes });
  if (minutes < 60 * 24) return readCopy('COPY_STAFF_AGE_HOURS', { count: Math.floor(minutes / 60) });
  return readCopy('COPY_STAFF_AGE_DAYS', { count: Math.floor(minutes / (60 * 24)) });
}

type ActionProps = { readonly work: WorkItem; readonly roles: readonly StaffRole[]; readonly onFailed: (code: string) => void; readonly onReleased: () => void };

function WorkActions({ work, roles, onFailed, onReleased }: ActionProps) {
  const navigate = useNavigate();
  const claim = async () => {
    const answer = await intakeAPI.claim(work.intake_id);
    if (answer.kind === 'ok') void navigate(`/intakes/${work.intake_id}`);
    else onFailed(answer.code);
  };
  const release = async () => {
    const answer = await intakeAPI.release(work.intake_id);
    if (answer.kind === 'ok') onReleased();
    else onFailed(answer.code);
  };
  const releasable = work.held && (work.held_by_me || roles.includes('admin'));
  return (
    <span className="flex flex-wrap items-center gap-2">
      {work.held_by_me ? <Link className="underline" to={`/intakes/${work.intake_id}`}>{readCopy('COPY_STAFF_OPEN_INTAKE')}</Link> : null}
      {!work.held && roles.includes(STEP_ROLES[work.step]) ? <Button size="small" onClick={() => void claim()}>{readCopy('COPY_STAFF_CLAIM')}</Button> : null}
      {work.held && !work.held_by_me ? <span className="text-ink-soft">{readCopy('COPY_STAFF_HELD')}</span> : null}
      {releasable ? <Button tone="secondary" size="small" onClick={() => void release()}>{readCopy('COPY_STAFF_RELEASE')}</Button> : null}
    </span>
  );
}

type List = { readonly items: readonly WorkItem[]; readonly read: number };

export function WorkListScreen({ roles }: { readonly roles: readonly StaffRole[] }) {
  const [list, setList] = useState<List | null>(null);
  const [error, setError] = useState<string | null>(null);
  const reload = useCallback(async () => {
    const answer = await intakeAPI.listWork();
    setError(answer.kind === 'ok' ? null : answer.code);
    if (answer.kind === 'ok') setList({ items: answer.value.data, read: Date.now() });
  }, []);
  useEffect(() => {
    void reload();
  }, [reload]);
  const rows = (list?.items ?? []).map((work) => ({
    id: work.intake_id,
    cells: [
      work.intake_id, readCopy(STEP_COPY[work.step]), describeAge(work.created, list?.read ?? 0),
      <WorkActions key="actions" work={work} roles={roles} onFailed={setError} onReleased={() => void reload()} />,
    ],
  }));
  return (
    <section className="grid gap-3">
      <h2 className="text-xl">{readCopy('COPY_STAFF_NAV_WORK')}</h2>
      {error === null ? null : <Notice tone="danger">{readCopy('COPY_INTAKE_ERROR', { code: error })}</Notice>}
      {list !== null && rows.length === 0 ? <p>{readCopy('COPY_STAFF_WORK_EMPTY')}</p> : null}
      {rows.length === 0 ? null : (
        <DataTable label={readCopy('COPY_STAFF_NAV_WORK')} rows={rows}
          columns={[readCopy('COPY_STAFF_COLUMN_INTAKE'), readCopy('COPY_STAFF_COLUMN_STEP'), readCopy('COPY_STAFF_COLUMN_AGE'), readCopy('COPY_STAFF_COLUMN_ACTIONS')]} />
      )}
      <Button tone="secondary" size="small" onClick={() => void reload()}>{readCopy('COPY_STAFF_REFRESH')}</Button>
    </section>
  );
}
