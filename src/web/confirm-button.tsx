// An action that cannot be undone: the first press asks, the second acts.
import { useState } from 'react';
import { readCopy, type CopyKey } from '@/copy/copy-shared';
import { Button } from '@/ui/button';

export function ConfirmButton({ label, confirm, busy, onConfirm }: { label: CopyKey; confirm: CopyKey; busy: boolean; onConfirm: () => void }) {
  const [asking, setAsking] = useState(false);
  if (!asking) return <Button tone="secondary" size="small" busy={busy} onClick={() => setAsking(true)}>{readCopy(label)}</Button>;
  const act = () => {
    setAsking(false);
    onConfirm();
  };
  return (
    <span className="flex flex-wrap gap-2">
      <Button tone="danger" size="small" onClick={act}>{readCopy(confirm)}</Button>
      <Button tone="secondary" size="small" onClick={() => setAsking(false)}>{readCopy('COPY_DASH_CANCEL')}</Button>
    </span>
  );
}
