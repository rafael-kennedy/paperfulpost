// Sends an event again to every endpoint that takes it now.
import { useState } from 'react';
import type { Mode } from '@/accounts/accounts-shared';
import { readCopy } from '@/copy/copy-shared';
import { eventViewSchema } from '@/events/events-shared';
import { Button } from '@/ui/button';
import { dashboardAPI } from '@/web/api-client';
import { ErrorNotice } from '@/web/error-notice';
import { useAction } from '@/web/use-action';

export function ResendButton({ mode, eventID }: { mode: Mode; eventID: string }) {
  const [sent, setSent] = useState(false);
  const resend = useAction(async (id: string) => dashboardAPI.post({ mode, path: `/v1/events/${id}/resend` }, eventViewSchema));
  const send = async () => {
    const answer = await resend.run(eventID);
    setSent(answer.kind === 'ok');
  };
  return (
    <span className="flex flex-col gap-1">
      <Button tone="secondary" size="small" busy={resend.busy} onClick={() => void send()}>{readCopy(sent ? 'COPY_DASH_EVENTS_RESENT' : 'COPY_DASH_EVENTS_RESEND')}</Button>
      <ErrorNotice code={resend.errorCode} />
    </span>
  );
}
