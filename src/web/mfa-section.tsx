// Two-step sign-in with an authenticator app: set up (the secret is shown
// once, confirmed with a code), new recovery codes (shown once) and turn
// off. Changing it after setup asks for a step-up.
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useState, type SyntheticEvent } from 'react';
import type { z } from 'zod';
import { mfaBeginSchema, noContentSchema, recoveryCodesSchema, sessionSchema } from '@/auth/auth-shared';
import { readCopy } from '@/copy/copy-shared';
import { Button } from '@/ui/button';
import { Field, TextInput } from '@/ui/form-controls';
import { authAPI } from '@/web/api-client';
import { ConfirmButton } from '@/web/confirm-button';
import { ErrorNotice } from '@/web/error-notice';
import { QueryResult } from '@/web/query-result';
import { SecretReveal } from '@/web/secret-reveal';
import { StepUpOutcome } from '@/web/step-up-outcome';
import { useAction } from '@/web/use-action';
import { useStepUpAction } from '@/web/use-step-up-action';

const QUERY_KEY = ['session', 'mfa'] as const;

function ConfirmSetup({ setup, onConfirmed }: { setup: z.infer<typeof mfaBeginSchema>; onConfirmed: (codes: string[]) => void }) {
  const [code, setCode] = useState('');
  const confirm = useAction(async (entered: string) => authAPI.post({ path: '/mfa/confirm', body: { code: entered } }, recoveryCodesSchema));
  const submit = async (event: SyntheticEvent) => {
    event.preventDefault();
    const answer = await confirm.run(code.trim());
    if (answer.kind === 'ok') onConfirmed(answer.value.recoveryCodes);
  };
  return (
    <form className="flex max-w-lg flex-col gap-3" onSubmit={(event) => void submit(event)}>
      <p>{readCopy('COPY_DASH_MFA_SETUP')}</p>
      <code data-testid="mfa-secret" className="break-all select-all">{setup.secret}</code>
      <p><a href={setup.otpauthURL}>{readCopy('COPY_DASH_MFA_OPEN_APP')}</a></p>
      <Field label={readCopy('COPY_DASH_MFA_CODE')}>
        {({ id }) => <TextInput id={id} required inputMode="numeric" autoComplete="one-time-code" value={code} onChange={(event) => setCode(event.target.value)} />}
      </Field>
      <Button type="submit" busy={confirm.busy}>{readCopy('COPY_DASH_MFA_TURN_ON')}</Button>
      <ErrorNotice code={confirm.errorCode} />
    </form>
  );
}

function MFAControls({ enabled }: { enabled: boolean }) {
  const queryClient = useQueryClient();
  const [setup, setSetup] = useState<z.infer<typeof mfaBeginSchema> | null>(null);
  const [codes, setCodes] = useState<string[] | null>(null);
  const reload = () => void queryClient.invalidateQueries({ queryKey: QUERY_KEY });
  const begin = useAction(async () => authAPI.post({ path: '/mfa' }, mfaBeginSchema));
  const start = async () => {
    const answer = await begin.run(undefined);
    if (answer.kind === 'ok') setSetup(answer.value);
  };
  const regenerate = useStepUpAction(async () => authAPI.post({ path: '/mfa/recovery-codes' }, recoveryCodesSchema), (value) => setCodes(value.recoveryCodes));
  const remove = useStepUpAction(async () => authAPI.post({ path: '/mfa/remove' }, noContentSchema), () => {
    setCodes(null);
    reload();
  });
  const onConfirmed = (issued: string[]) => {
    setSetup(null);
    setCodes(issued);
    reload();
  };
  return (
    <div className="flex flex-col gap-3">
      <p>{readCopy(enabled ? 'COPY_DASH_MFA_ON' : 'COPY_DASH_MFA_OFF')}</p>
      {codes === null ? null : <SecretReveal title="COPY_DASH_MFA_RECOVERY_TITLE" secret={codes.join(' ')} onDone={() => setCodes(null)} />}
      {!enabled && setup === null ? <Button busy={begin.busy} onClick={() => void start()}>{readCopy('COPY_DASH_MFA_SET_UP')}</Button> : null}
      <ErrorNotice code={begin.errorCode} />
      {!enabled && setup !== null ? <ConfirmSetup setup={setup} onConfirmed={onConfirmed} /> : null}
      {enabled ? (
        <>
          <ConfirmButton label="COPY_DASH_MFA_NEW_CODES" confirm="COPY_DASH_MFA_NEW_CODES_CONFIRM" busy={regenerate.busy} onConfirm={() => regenerate.run(undefined)} />
          <StepUpOutcome action={regenerate} />
          <ConfirmButton label="COPY_DASH_MFA_REMOVE" confirm="COPY_DASH_MFA_REMOVE_CONFIRM" busy={remove.busy} onConfirm={() => remove.run(undefined)} />
          <StepUpOutcome action={remove} />
        </>
      ) : null}
    </div>
  );
}

export function MFASection() {
  const session = useQuery({ queryKey: QUERY_KEY, queryFn: async () => authAPI.get('/session', sessionSchema) });
  return <QueryResult answer={session.data}>{(value) => <MFAControls enabled={value.mfaEnabled} />}</QueryResult>;
}
