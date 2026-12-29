// What every auth page shares: the frame, the config load, the bot check
// box, the link token from the address and error wording.
import { useEffect, useRef, useState, type ReactNode, type SyntheticEvent } from 'react';
import { readCopy, type CopyKey } from '@/copy/copy-shared';
import { fetchAuthConfig } from '@/auth/auth-api-client';
import type { AuthConfig } from '@/auth/auth-shared';
import { renderBotCheck } from '@/auth/turnstile-browser';
import { Notice } from '@/ui/notice';

const ERROR_COPY: Readonly<Record<string, CopyKey>> = {
  ERR_SIGN_IN_FAILED: 'COPY_AUTH_ERROR_SIGN_IN_FAILED',
  ERR_SECOND_FACTOR_INVALID: 'COPY_AUTH_ERROR_SECOND_FACTOR_INVALID',
  ERR_LINK_INVALID: 'COPY_AUTH_ERROR_LINK_INVALID',
  ERR_BOT_CHECK_FAILED: 'COPY_AUTH_ERROR_BOT_CHECK_FAILED',
  ERR_RATE_LIMITED: 'COPY_AUTH_ERROR_RATE_LIMITED',
  ERR_TERMS_UNAVAILABLE: 'COPY_AUTH_ERROR_TERMS_UNAVAILABLE',
  ERR_INVALID_REQUEST: 'COPY_AUTH_ERROR_INVALID_REQUEST',
};

export function ErrorNotice({ code }: { code: string | null }) {
  if (code === null) return null;
  return <Notice tone="danger" title={readCopy(ERROR_COPY[code] ?? 'COPY_AUTH_ERROR_OTHER', { code })} />;
}

export function AuthFrame({ title, children }: { title: CopyKey; children: ReactNode }) {
  return (
    <main className="mx-auto grid max-w-md gap-6 p-6 font-serif text-ink">
      <p className="font-display text-lg">paperfulpost</p>
      <h1 className="font-display text-2xl">{readCopy(title)}</h1>
      {children}
    </main>
  );
}

export function useAuthConfig(): AuthConfig | null | 'error' {
  const [config, setConfig] = useState<AuthConfig | null | 'error'>(null);
  useEffect(() => {
    void fetchAuthConfig().then((call) => setConfig(call.kind === 'ok' ? call.value : 'error'));
  }, []);
  return config;
}

// The Turnstile box; locally it reports the pass token without a box.
export function BotCheckBox({ siteKey, onToken }: { siteKey: string | null; onToken: (token: string | null) => void }) {
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (box.current !== null) void renderBotCheck(box.current, siteKey, onToken);
  }, [siteKey, onToken]);
  return <div ref={box} />;
}

// The token a mailed link carries after #, removed from the address bar so
// it does not linger in history.
function readLinkToken(): string | null {
  const token = new URLSearchParams(window.location.hash.slice(1)).get('token');
  if (token !== null) window.history.replaceState(null, '', window.location.pathname);
  return token;
}

export function useLinkToken(): string | null {
  const [token] = useState(readLinkToken);
  return token;
}

// A form submit that runs one call at a time and keeps its error code.
export function useSubmit(run: () => Promise<string | null>) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const submit = (event: SyntheticEvent) => {
    event.preventDefault();
    setBusy(true);
    setError(null);
    void run().then((code) => {
      setError(code);
      setBusy(false);
    });
  };
  return { busy, error, submit };
}

export function PageLink({ href, label }: { href: string; label: CopyKey }) {
  return <a className="underline" href={href}>{readCopy(label)}</a>;
}
