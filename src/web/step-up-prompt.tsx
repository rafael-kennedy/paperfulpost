// Asks for the password, or the authenticator code when two-step sign-in is
// on, before an action that needs a fresh check. onConfirmed runs the
// action again.
import { useQuery } from '@tanstack/react-query';
import { useState, type SyntheticEvent } from 'react';
import { authStatusSchema, sessionSchema } from '@/auth/auth-shared';
import { readCopy } from '@/copy/copy-shared';
import { Button } from '@/ui/button';
import { Field, TextInput } from '@/ui/form-controls';
import { authAPI } from '@/web/api-client';
import { ErrorNotice } from '@/web/error-notice';
import { useAction } from '@/web/use-action';

export function StepUpPrompt({ onConfirmed, onCancel }: { onConfirmed: () => void; onCancel: () => void }) {
  const session = useQuery({ queryKey: ['session', 'step-up'], queryFn: async () => authAPI.get('/session', sessionSchema), staleTime: 0 });
  const [value, setValue] = useState('');
  const stepUp = useAction(async (body: { password: string } | { code: string }) => authAPI.post({ path: '/step-up', body }, authStatusSchema));
  if (session.data === undefined) return <p>{readCopy('COPY_DASH_LOADING')}</p>;
  if (session.data.kind === 'error') return <ErrorNotice code={session.data.code} />;
  const { mfaEnabled } = session.data.value;
  const submit = async (event: SyntheticEvent) => {
    event.preventDefault();
    const answer = await stepUp.run(mfaEnabled ? { code: value.trim() } : { password: value });
    if (answer.kind === 'ok') onConfirmed();
  };
  return (
    <form className="flex max-w-sm flex-col gap-3 border-l-2 border-rule-strong bg-paper-deep px-4 py-3" onSubmit={(event) => void submit(event)}>
      <Field label={readCopy(mfaEnabled ? 'COPY_DASH_STEP_UP_CODE' : 'COPY_DASH_STEP_UP_PASSWORD')}>
        {({ id }) => (
          <TextInput
            id={id}
            type={mfaEnabled ? 'text' : 'password'}
            inputMode={mfaEnabled ? 'numeric' : 'text'}
            autoComplete={mfaEnabled ? 'one-time-code' : 'current-password'}
            autoFocus
            required
            value={value}
            onChange={(event) => setValue(event.target.value)}
          />
        )}
      </Field>
      <ErrorNotice code={stepUp.errorCode} />
      <span className="flex gap-2">
        <Button type="submit" size="small" busy={stepUp.busy}>{readCopy('COPY_DASH_STEP_UP_CONFIRM')}</Button>
        <Button tone="secondary" size="small" onClick={onCancel}>{readCopy('COPY_DASH_CANCEL')}</Button>
      </span>
    </form>
  );
}
