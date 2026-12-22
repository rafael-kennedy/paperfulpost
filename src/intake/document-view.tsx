// A document view: asking for one is audited and answers a short-lived
// link on the files origin, which the staff member then opens.
import { useState } from 'react';
import { readCopy } from '@/copy/copy-shared';
import { intakeAPI, type DocumentView } from '@/intake/intake-api-client';
import { Button } from '@/ui/button';
import { Notice } from '@/ui/notice';

type Props = { readonly intakeID: string; readonly view: DocumentView; readonly label: string };

export function DocumentViewButton({ intakeID, view, label }: Props) {
  const [link, setLink] = useState<{ readonly url: string } | { readonly code: string } | null>(null);
  const ask = async () => {
    const answer = await intakeAPI.view(intakeID, view);
    setLink(answer.kind === 'ok' ? { url: answer.value.url } : { code: answer.code });
  };
  if (link !== null && 'url' in link) {
    return <a className="underline" href={link.url} target="_blank" rel="noopener noreferrer">{readCopy('COPY_STAFF_OPEN_VIEW', { document: label })}</a>;
  }
  return (
    <span className="inline-flex items-center gap-2">
      <Button tone="secondary" size="small" onClick={() => void ask()}>{label}</Button>
      {link === null ? null : <Notice tone="danger">{readCopy('COPY_INTAKE_ERROR', { code: link.code })}</Notice>}
    </span>
  );
}
