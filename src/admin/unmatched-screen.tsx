// Unmatched mail, for an admin: claim an envelope, look at it, search for
// the request by the signer's exact name and the page count, and send it
// back to the scan step for a receiver to match by hint.
import { useState } from 'react';
import { z } from 'zod';
import { unmatchedIntakeSchema, unmatchedSearchResultSchema, type UnmatchedSearchResult } from '@/admin/admin-shared';
import { readCopy } from '@/copy/copy-shared';
import { Button } from '@/ui/button';
import { Field, TextInput } from '@/ui/form-controls';
import { DocumentViewButton } from '@/web/document-view-button';
import { staffAPI } from '@/web/staff-api';
import { StaffError } from '@/web/staff-error';
import { useStaffAction, useStaffRead } from '@/web/use-staff-action';

const listSchema = z.object({ data: z.array(unmatchedIntakeSchema) });
const claimedSchema = z.object({ claimed: z.boolean() });
const reopenedSchema = z.object({ reopened: z.boolean() });
const releasedSchema = z.object({ released: z.boolean() });
type Unmatched = z.infer<typeof unmatchedIntakeSchema>;

function Matches({ result }: { readonly result: UnmatchedSearchResult }) {
  if (result.result === 'too_many_candidates') return <p role="status">{readCopy('COPY_STAFF_TOO_MANY')}</p>;
  if (result.matches.length === 0) return <p role="status">{readCopy('COPY_STAFF_NO_MATCH')}</p>;
  return (
    <ul role="status">
      {result.matches.map((match) => <li key={match.request_id}>{readCopy('COPY_STAFF_MATCH_ROW', { request: match.request_id, account: match.account_id, created: match.created })}</li>)}
    </ul>
  );
}

// The name is sent only in the POST body and kept nowhere.
function Search({ intakeID }: { readonly intakeID: string }) {
  const [name, setName] = useState('');
  const [pages, setPages] = useState('');
  const [result, setResult] = useState<UnmatchedSearchResult | null>(null);
  const { busy, error, run } = useStaffAction();
  const search = async () => run(async () => staffAPI.post(
    { path: `/admin/unmatched/${intakeID}/search`, body: { signer_name: name, page_count: Number.parseInt(pages, 10) } }, unmatchedSearchResultSchema), setResult);
  return (
    <div className="grid gap-2">
      <Field label={readCopy('COPY_STAFF_SIGNER_NAME')}>{({ id }) => <TextInput id={id} autoComplete="off" value={name} onChange={(event) => setName(event.target.value)} />}</Field>
      <Field label={readCopy('COPY_STAFF_PAGE_COUNT')}>{({ id }) => <TextInput id={id} inputMode="numeric" value={pages} onChange={(event) => setPages(event.target.value)} />}</Field>
      <Button size="small" busy={busy} disabled={name.trim() === '' || !/^\d+$/u.test(pages)} onClick={() => void search()}>{readCopy('COPY_STAFF_SEARCH')}</Button>
      <StaffError code={error} />
      {result === null ? null : <Matches result={result} />}
    </div>
  );
}

function Envelope({ envelope, onChanged }: { readonly envelope: Unmatched; readonly onChanged: () => void }) {
  const { busy, error, run } = useStaffAction();
  const id = envelope.intake_id;
  const act = async <T,>(path: string, schema: z.ZodType<T>) => run(async () => staffAPI.post({ path }, schema), onChanged);
  const pages = Array.from({ length: envelope.scan_page_count }, (_unused, index) => index + 1);
  return (
    <div className="grid gap-2 border-t border-rule pt-2" data-intake={id}>
      <p className="font-medium">{readCopy('COPY_STAFF_UNMATCHED_ROW', { intake: id, pages: envelope.scan_page_count, created: envelope.created })}</p>
      {envelope.held_by_me ? (
        <>
          <DocumentViewButton intakeID={id} view={{ scanPage: null, kind: 'envelope' }} label={readCopy('COPY_STAFF_VIEW_ENVELOPE')} />
          {pages.map((page) => <DocumentViewButton key={page} intakeID={id} view={{ scanPage: page, kind: 'upload' }} label={readCopy('COPY_STAFF_VIEW_UPLOAD', { page })} />)}
          <Search intakeID={id} />
          <Button tone="secondary" size="small" busy={busy} onClick={() => void act(`/admin/unmatched/${id}/reopen`, reopenedSchema)}>{readCopy('COPY_STAFF_REOPEN_SCAN')}</Button>
          <Button tone="secondary" size="small" busy={busy} onClick={() => void act(`/intakes/${id}/release`, releasedSchema)}>{readCopy('COPY_STAFF_RELEASE')}</Button>
        </>
      ) : null}
      {envelope.held ? null : <Button size="small" busy={busy} onClick={() => void act(`/admin/unmatched/${id}/claim`, claimedSchema)}>{readCopy('COPY_STAFF_CLAIM')}</Button>}
      {envelope.held && !envelope.held_by_me ? <p className="text-ink-soft">{readCopy('COPY_STAFF_HELD')}</p> : null}
      <StaffError code={error} />
    </div>
  );
}

export function UnmatchedScreen() {
  const { answer, reload } = useStaffRead('/admin/unmatched', listSchema);
  return (
    <section className="grid gap-3">
      <h2 className="text-xl">{readCopy('COPY_STAFF_NAV_UNMATCHED')}</h2>
      {answer?.kind === 'error' ? <StaffError code={answer.code} /> : null}
      {answer?.kind === 'ok' && answer.value.data.length === 0 ? <p>{readCopy('COPY_STAFF_WORK_EMPTY')}</p> : null}
      {answer?.kind === 'ok' ? answer.value.data.map((envelope) => <Envelope key={envelope.intake_id} envelope={envelope} onChanged={() => void reload()} />) : null}
    </section>
  );
}
