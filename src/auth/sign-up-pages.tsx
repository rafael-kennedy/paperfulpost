// Sign up: the email form, then the mailed link's page, where the password
// is chosen and the terms, DPA and AUP are accepted together. The welcome
// screen shows the test key once.
import { useState } from 'react';
import { readCopy, type CopyKey } from '@/copy/copy-shared';
import { completeSignUp, requestSignUp } from '@/auth/auth-api-client';
import type { AuthConfig } from '@/auth/auth-shared';
import { AuthFrame, BotCheckBox, ErrorNotice, PageLink, useAuthConfig, useLinkToken, useSubmit } from '@/auth/auth-page-kit';
import { Button } from '@/ui/button';
import { CheckboxField, Field, TextInput } from '@/ui/form-controls';
import { Notice } from '@/ui/notice';
import { readAfterSignInPath } from '@/web/after-sign-in-browser';

const LEGAL_COPY: Readonly<Record<AuthConfig['legalDocuments'][number]['kind'], CopyKey>> = {
  terms: 'COPY_AUTH_LEGAL_TERMS',
  dpa: 'COPY_AUTH_LEGAL_DPA',
  aup: 'COPY_AUTH_LEGAL_AUP',
};

function SignUpForm({ config }: { config: AuthConfig }) {
  const [email, setEmail] = useState('');
  const [botToken, setBotToken] = useState<string | null>(null);
  const [sent, setSent] = useState(false);
  const { busy, error, submit } = useSubmit(async () => {
    const call = await requestSignUp(email, botToken);
    if (call.kind === 'error') return call.code;
    setSent(true);
    return null;
  });
  if (sent) return <Notice tone="success" title={readCopy('COPY_AUTH_CHECK_EMAIL_TITLE')}>{readCopy('COPY_AUTH_SIGN_UP_SENT')}</Notice>;
  return (
    <form className="grid gap-4" onSubmit={submit}>
      <Field label={readCopy('COPY_AUTH_EMAIL_LABEL')}>
        {({ id, describedBy }) => <TextInput id={id} aria-describedby={describedBy} type="email" autoComplete="email" required value={email} onChange={(event) => setEmail(event.target.value)} />}
      </Field>
      <BotCheckBox siteKey={config.turnstileSiteKey} onToken={setBotToken} />
      <ErrorNotice code={error} />
      <Button type="submit" busy={busy} disabled={botToken === null}>{readCopy('COPY_AUTH_SIGN_UP_SUBMIT')}</Button>
    </form>
  );
}

function SignUpBody({ config }: { config: AuthConfig | null | 'error' }) {
  if (config === null) return <p className="text-ink-soft">{readCopy('COPY_AUTH_LOADING')}</p>;
  if (config === 'error') return <ErrorNotice code="ERR_INTERNAL" />;
  if (!config.signUpOpen) return <Notice title={readCopy('COPY_AUTH_SIGN_UP_CLOSED')} />;
  return <SignUpForm config={config} />;
}

export function SignUpPage() {
  const config = useAuthConfig();
  return (
    <AuthFrame title="COPY_AUTH_SIGN_UP_TITLE">
      <SignUpBody config={config} />
      <p><PageLink href="/auth/sign-in" label="COPY_AUTH_HAVE_ACCOUNT" /></p>
    </AuthFrame>
  );
}

function LegalDocuments({ config }: { config: AuthConfig | null | 'error' }) {
  if (config === null || config === 'error') return null;
  return (
    <ul className="list-disc pl-6">
      {config.legalDocuments.map((document) => (
        <li key={document.kind}><a className="underline" href={document.url} target="_blank" rel="noreferrer">{readCopy(LEGAL_COPY[document.kind])}</a></li>
      ))}
    </ul>
  );
}

function Welcome({ testKey }: { testKey: string }) {
  return (
    <div className="grid gap-4">
      <Notice tone="success" title={readCopy('COPY_AUTH_WELCOME_TITLE')}>{readCopy('COPY_AUTH_WELCOME_KEY_ONCE')}</Notice>
      <code className="break-all bg-paper-deep p-3">{testKey}</code>
      <PageLink href={readAfterSignInPath()} label="COPY_AUTH_CONTINUE" />
    </div>
  );
}

export function CompleteSignUpPage() {
  const token = useLinkToken();
  const config = useAuthConfig();
  const [password, setPassword] = useState('');
  const [accepted, setAccepted] = useState(false);
  const [testKey, setTestKey] = useState<string | null>(null);
  const { busy, error, submit } = useSubmit(async () => {
    const call = await completeSignUp(token ?? '', password);
    if (call.kind === 'error') return call.code;
    setTestKey(call.value.testKey);
    return null;
  });
  if (testKey !== null) return <AuthFrame title="COPY_AUTH_COMPLETE_SIGN_UP_TITLE"><Welcome testKey={testKey} /></AuthFrame>;
  return (
    <AuthFrame title="COPY_AUTH_COMPLETE_SIGN_UP_TITLE">
      {token === null ? <ErrorNotice code="ERR_LINK_INVALID" /> : null}
      <form className="grid gap-4" onSubmit={submit}>
        <Field label={readCopy('COPY_AUTH_NEW_PASSWORD_LABEL')} hint={readCopy('COPY_AUTH_PASSWORD_HINT')}>
          {({ id, describedBy }) => <TextInput id={id} aria-describedby={describedBy} type="password" autoComplete="new-password" minLength={12} required value={password} onChange={(event) => setPassword(event.target.value)} />}
        </Field>
        <p>{readCopy('COPY_AUTH_LEGAL_INTRO')}</p>
        <LegalDocuments config={config} />
        <CheckboxField label={readCopy('COPY_AUTH_LEGAL_ACCEPT')} checked={accepted} onChange={setAccepted} />
        <ErrorNotice code={error} />
        <Button type="submit" busy={busy} disabled={token === null || !accepted}>{readCopy('COPY_AUTH_COMPLETE_SIGN_UP_SUBMIT')}</Button>
      </form>
    </AuthFrame>
  );
}
