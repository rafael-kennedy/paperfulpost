// Split review: an envelope whose pages belong to more than one account or
// mode is split only after a second person has looked at which pages go to
// which request.
import { readCopy } from '@/copy/copy-shared';
import { intakeAPI, type IntakeState } from '@/intake/intake-api-client';
import { Button } from '@/ui/button';
import { Notice } from '@/ui/notice';
import { DocumentViewButton } from '@/web/document-view-button';
import { useState } from 'react';

export function SplitReviewStep({ intake, onSplit }: { readonly intake: IntakeState; readonly onSplit: (outcome: string) => void }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const confirm = async () => {
    setBusy(true);
    const answer = await intakeAPI.split(intake.id);
    setBusy(false);
    if (answer.kind === 'ok') onSplit(answer.value.outcome);
    else setError(answer.code);
  };
  return (
    <div className="grid gap-3">
      <DocumentViewButton intakeID={intake.id} view={{ scanPage: null, kind: 'envelope' }} label={readCopy('COPY_STAFF_VIEW_ENVELOPE')} />
      {intake.requests.map((request) => (
        <section key={request.request_id} className="grid gap-2 border-t border-rule pt-2" data-request={request.request_id}>
          <p className="font-medium">{readCopy('COPY_INTAKE_REQUEST', { request: request.request_id, missing: request.missing_pages })}</p>
          <ul className="grid gap-1">
            {intake.pages.filter((page) => page.request_id === request.request_id).map((page) => (
              <li key={page.scan_page} className="flex flex-wrap items-center gap-2">
                <span>{readCopy('COPY_STAFF_SPLIT_PAGE', { scan: page.scan_page, page: page.page })}</span>
                <DocumentViewButton intakeID={intake.id} view={{ scanPage: page.scan_page, kind: 'upload' }} label={readCopy('COPY_STAFF_VIEW_UPLOAD', { page: page.scan_page })} />
              </li>
            ))}
          </ul>
        </section>
      ))}
      <Button busy={busy} onClick={() => void confirm()}>{readCopy('COPY_STAFF_CONFIRM_SPLIT')}</Button>
      {error === null ? null : <Notice tone="danger">{readCopy('COPY_INTAKE_ERROR', { code: error })}</Notice>}
    </div>
  );
}
