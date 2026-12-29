// Sign in with its second factor step, the forgotten password pair and
// the email change confirmation. Every answer reads the same whether or
// not the email has an account.
import { useState } from 'react';
import { readCopy } from '@/copy/copy-shared';
import { completePasswordReset, confirmEmailChange, passSecondFactor, requestPasswordReset, signIn } from '@/auth/auth-api-client';
import { AUTH_STATUS_SECOND_FACTOR, type AuthConfig } from '@/auth/auth-shared';
import { AuthFrame, BotCheckBox, ErrorNotice, PageLink, useAuthConfig, useLinkToken, useSubmit } from '@/auth/auth-page-kit';
import { Button } from '@/ui/button';
import { Field, TextInput } from '@/ui/form-controls';
import { Notice } from '@/ui/notice';
import { readAfterSignInPath } from '@/web/after-sign-in-browser';

function EmailInput({ email, setEmail }: { email: string; setEmail: (email: string) => void }) {
  return (
    <Field label={readCopy('COPY_AUTH_EMAIL_LABEL')}>
      {({ id, describedBy }) => <TextInput id={id} aria-describedby={describedBy} type="email" autoComplete="email" required value={email} onChange={(event) => setEmail(event.target.value)} />}
    </Field>
  );
}

function SecondFactorForm() {
  const [code, setCode] = useState('');
  const { busy, error, submit } = useSubmit(async () => {
    const call = await passSecondFactor(code);
    if (call.kind === 'error') return call.code;
    window.location.assign(readAfterSignInPath());
    return null;
  });
  return (
    <form className="grid gap-4" onSubmit={submit}>
      <Field label={readCopy('COPY_AUTH_SECOND_FACTOR_LABEL')} hint={readCopy('COPY_AUTH_SECOND_FACTOR_HINT')}>
        {({ id, describedBy }) => <TextInput id={id} aria-describedby={describedBy} autoComplete="one-time-code" required value={code} onChange={(event) => setCode(event.target.value)} />}
      </Field>
      <ErrorNotice code={error} />
      <Button type="submit" busy={busy}>{readCopy('COPY_AUTH_SECOND_FACTOR_SUBMIT')}</Button>
    </form>
  );
}

function SignInForm({ config, onSecondFactor }: { config: AuthConfig; onSecondFactor: () => void }) {
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [botToken, setBotToken] = useState<string | null>(null);
  const { busy, error, submit } = useSubmit(async () => {
    const call = await signIn(email, password, botToken);
    if (call.kind === 'error') return call.code;
    if (call.value.status === AUTH_STATUS_SECOND_FACTOR) onSecondFactor();
    else window.location.assign(readAfterSignInPath());
    return null;
  });
  return (
    <form className="grid gap-4" onSubmit={submit}>
      <EmailInput email={email} setEmail={setEmail} />
      <Field label={readCopy('COPY_AUTH_PASSWORD_LABEL')}>
        {({ id, describedBy }) => <TextInput id={id} aria-describedby={describedBy} type="password" autoComplete="current-password" required value={password} onChange={(event) => setPassword(event.target.value)} />}
      </Field>
      <BotCheckBox siteKey={config.turnstileSiteKey} onToken={setBotToken} />
      <ErrorNotice code={error} />
      <Button type="submit" busy={busy} disabled={botToken === null}>{readCopy('COPY_AUTH_SIGN_IN_SUBMIT')}</Button>
    </form>
  );
}

function SignInBody({ config }: { config: AuthConfig | null | 'error' }) {
  const [secondFactor, setSecondFactor] = useState(false);
  if (config === null) return <p className="text-ink-soft">{readCopy('COPY_AUTH_LOADING')}</p>;
  if (config === 'error') return <ErrorNotice code="ERR_INTERNAL" />;
  if (secondFactor) return <SecondFactorForm />;
  return <SignInForm config={config} onSecondFactor={() => setSecondFactor(true)} />;
}

export function SignInPage() {
  const config = useAuthConfig();
  return (
    <AuthFrame title="COPY_AUTH_SIGN_IN_TITLE">
      <SignInBody config={config} />
      <p className="flex gap-4">
        <PageLink href="/auth/forgot-password" label="COPY_AUTH_FORGOT_PASSWORD_LINK" />
        <PageLink href="/auth/sign-up" label="COPY_AUTH_SIGN_UP_LINK" />
      </p>
    </AuthFrame>
  );
}

function ForgotPasswordForm({ config }: { config: AuthConfig }) {
  const [email, setEmail] = useState('');
  const [botToken, setBotToken] = useState<string | null>(null);
  const [sent, setSent] = useState(false);
  const { busy, error, submit } = useSubmit(async () => {
    const call = await requestPasswordReset(email, botToken);
    if (call.kind === 'error') return call.code;
    setSent(true);
    return null;
  });
  if (sent) return <Notice tone="success" title={readCopy('COPY_AUTH_CHECK_EMAIL_TITLE')}>{readCopy('COPY_AUTH_RESET_SENT')}</Notice>;
  return (
    <form className="grid gap-4" onSubmit={submit}>
      <EmailInput email={email} setEmail={setEmail} />
      <BotCheckBox siteKey={config.turnstileSiteKey} onToken={setBotToken} />
      <ErrorNotice code={error} />
      <Button type="submit" busy={busy} disabled={botToken === null}>{readCopy('COPY_AUTH_RESET_REQUEST_SUBMIT')}</Button>
    </form>
  );
}

export function ForgotPasswordPage() {
  const config = useAuthConfig();
  return (
    <AuthFrame title="COPY_AUTH_FORGOT_PASSWORD_TITLE">
      {config === null || config === 'error' ? <ErrorNotice code={config === null ? null : 'ERR_INTERNAL'} /> : <ForgotPasswordForm config={config} />}
    </AuthFrame>
  );
}

export function ResetPasswordPage() {
  const token = useLinkToken();
  const [password, setPassword] = useState('');
  const [done, setDone] = useState(false);
  const { busy, error, submit } = useSubmit(async () => {
    const call = await completePasswordReset(token ?? '', password);
    if (call.kind === 'error') return call.code;
    setDone(true);
    return null;
  });
  if (done) return <AuthFrame title="COPY_AUTH_RESET_PASSWORD_TITLE"><Notice tone="success" title={readCopy('COPY_AUTH_RESET_DONE')} /><PageLink href="/auth/sign-in" label="COPY_AUTH_SIGN_IN_LINK" /></AuthFrame>;
  return (
    <AuthFrame title="COPY_AUTH_RESET_PASSWORD_TITLE">
      {token === null ? <ErrorNotice code="ERR_LINK_INVALID" /> : null}
      <form className="grid gap-4" onSubmit={submit}>
        <Field label={readCopy('COPY_AUTH_NEW_PASSWORD_LABEL')} hint={readCopy('COPY_AUTH_PASSWORD_HINT')}>
          {({ id, describedBy }) => <TextInput id={id} aria-describedby={describedBy} type="password" autoComplete="new-password" minLength={12} required value={password} onChange={(event) => setPassword(event.target.value)} />}
        </Field>
        <ErrorNotice code={error} />
        <Button type="submit" busy={busy} disabled={token === null}>{readCopy('COPY_AUTH_RESET_SUBMIT')}</Button>
      </form>
    </AuthFrame>
  );
}

// Confirms on a press, not on load, so a mail scanner opening the link
// changes nothing.
export function ConfirmEmailChangePage() {
  const token = useLinkToken();
  const [done, setDone] = useState(false);
  const { busy, error, submit } = useSubmit(async () => {
    const call = await confirmEmailChange(token ?? '');
    if (call.kind === 'error') return call.code;
    setDone(true);
    return null;
  });
  if (done) return <AuthFrame title="COPY_AUTH_CONFIRM_EMAIL_TITLE"><Notice tone="success" title={readCopy('COPY_AUTH_CONFIRM_EMAIL_DONE')} /><PageLink href="/auth/sign-in" label="COPY_AUTH_SIGN_IN_LINK" /></AuthFrame>;
  return (
    <AuthFrame title="COPY_AUTH_CONFIRM_EMAIL_TITLE">
      {token === null ? <ErrorNotice code="ERR_LINK_INVALID" /> : null}
      <form className="grid gap-4" onSubmit={submit}>
        <ErrorNotice code={error} />
        <Button type="submit" busy={busy} disabled={token === null}>{readCopy('COPY_AUTH_CONFIRM_EMAIL_SUBMIT')}</Button>
      </form>
    </AuthFrame>
  );
}
