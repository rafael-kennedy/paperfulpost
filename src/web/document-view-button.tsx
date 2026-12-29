// A document view: asking for one is audited and answers a short-lived
// link on the files origin, which the staff member then opens.
import { useState } from 'react';
import { z } from 'zod';
import { readCopy } from '@/copy/copy-shared';
import type { DocumentView } from '@/intake/intake-shared';
import { Button } from '@/ui/button';
import { staffAPI } from '@/web/staff-api';
import { StaffError } from '@/web/staff-error';

const viewLinkSchema = z.object({ url: z.url() });

export async function askDocumentView(intakeID: string, view: DocumentView) {
  return staffAPI.post({ path: `/intakes/${intakeID}/view`, body: { scan_page: view.scanPage, kind: view.kind } }, viewLinkSchema);
}

type Props = { readonly intakeID: string; readonly view: DocumentView; readonly label: string };

export function DocumentViewButton({ intakeID, view, label }: Props) {
  const [link, setLink] = useState<{ readonly url: string } | { readonly code: string } | null>(null);
  const ask = async () => {
    const answer = await askDocumentView(intakeID, view);
    setLink(answer.kind === 'ok' ? { url: answer.value.url } : { code: answer.code });
  };
  if (link !== null && 'url' in link) {
    return <a className="underline" href={link.url} target="_blank" rel="noopener noreferrer">{readCopy('COPY_STAFF_OPEN_VIEW', { document: label })}</a>;
  }
  return (
    <span className="inline-flex items-center gap-2">
      <Button tone="secondary" size="small" onClick={() => void ask()}>{label}</Button>
      <StaffError code={link === null ? null : link.code} />
    </span>
  );
}
