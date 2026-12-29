// A secret the server answers once: shown until dismissed, with a copy
// button.
import { useState } from 'react';
import { readCopy, type CopyKey } from '@/copy/copy-shared';
import { Button } from '@/ui/button';
import { Notice } from '@/ui/notice';

export function SecretReveal({ title, secret, onDone }: { title: CopyKey; secret: string; onDone: () => void }) {
  const [copied, setCopied] = useState(false);
  const copy = async () => {
    await navigator.clipboard.writeText(secret);
    setCopied(true);
  };
  return (
    <Notice tone="success" title={readCopy(title)}>
      <p>{readCopy('COPY_DASH_SECRET_ONCE')}</p>
      <code data-testid="revealed-secret" className="mt-2 block break-all select-all">{secret}</code>
      <div className="mt-3 flex gap-2">
        <Button size="small" onClick={() => void copy()}>{readCopy(copied ? 'COPY_DASH_COPIED' : 'COPY_DASH_COPY')}</Button>
        <Button tone="secondary" size="small" onClick={onDone}>{readCopy('COPY_DASH_SECRET_DONE')}</Button>
      </div>
    </Notice>
  );
}
