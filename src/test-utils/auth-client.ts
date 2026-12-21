// A browser on the app origin talking to /auth/api/* through the API app,
// as the auth pages do: the app Origin, JSON bodies, a cookie jar holding
// the session cookie, and a connection address. Plus the steps most auth
// tests repeat: published legal documents and a completed sign up.
import { LOCAL_BOT_PASS_TOKEN } from '@/bot-check/bot-check-shared';
import { computeTOTPCode, computeTOTPStep } from '@/crypto/crypto-contract';
import { generateLegalDocument } from '@/legal/generate-legal-document';
import { legalDocumentsTable } from '@/legal/legal-schema';
import { createRng } from '@/seed/create-rng';
import { insertGeneratedRow } from '@/seed/insert-generated-row';
import { TEST_ORIGINS, type TestApp } from '@/test-utils/setup-app';

export type AuthResponse = { readonly status: number; readonly body: Record<string, unknown> };

export type AuthTestClient = {
  readonly post: (path: string, json?: unknown, headers?: Readonly<Record<string, string>>) => Promise<AuthResponse>;
  readonly get: (path: string) => Promise<AuthResponse>;
  // The session cookie's value, or null.
  readonly sessionToken: () => string | null;
};

const COOKIE_PATTERN = /^(?:__Host-)?pfp_session=([^;]*)/u;

export function createAuthTestClient(app: TestApp, ip = '198.51.100.7'): AuthTestClient {
  let cookie: string | null = null;
  const send = async (method: string, path: string, init: { json?: unknown; headers?: Readonly<Record<string, string>> }): Promise<AuthResponse> => {
    const headers = new Headers({ origin: TEST_ORIGINS.app, 'cf-connecting-ip': ip, ...init.headers });
    if (cookie !== null) headers.set('cookie', `__Host-pfp_session=${cookie}`);
    if (method === 'POST') headers.set('content-type', 'application/json');
    const response = await app.api.request(`${TEST_ORIGINS.app}/auth/api${path}`, {
      method, headers, body: method === 'POST' ? JSON.stringify(init.json ?? {}) : null,
    });
    const set = COOKIE_PATTERN.exec(response.headers.get('set-cookie') ?? '');
    if (set !== null) cookie = set[1] === '' ? null : (set[1] ?? null);
    const text = await response.text();
    return { status: response.status, body: (text === '' ? {} : JSON.parse(text)) as Record<string, unknown> };
  };
  return {
    post: async (path, json, headers) => send('POST', path, { json, ...(headers === undefined ? {} : { headers }) }),
    get: async (path) => send('GET', path, {}),
    sessionToken: () => cookie,
  };
}

// One effective terms, DPA and AUP version each.
export async function publishLegalDocuments(app: TestApp): Promise<void> {
  const rng = createRng(7);
  for (const kind of ['terms', 'dpa', 'aup'] as const) {
    await insertGeneratedRow(app.sql, legalDocumentsTable, generateLegalDocument({ kind, effectiveAt: new Date(app.clock.now().getTime() - 86_400_000) }, rng));
  }
}

// The token in the fragment of the last email's link to this address.
export function readEmailedToken(app: TestApp, to: string): string {
  const email = app.authEmail.sent.filter((sent) => sent.to === to).at(-1);
  const token = /#token=([^\s]+)/u.exec(email?.text ?? '')?.[1];
  if (token === undefined) throw new TypeError(`no emailed link to ${to}`);
  return decodeURIComponent(token);
}

export const TEST_PASSWORD = 'correct horse battery staple';

// Signs up through the emailed link; the client holds the new session.
export async function signUpThroughLink(app: TestApp, client: AuthTestClient, email: string): Promise<{ readonly testKey: string }> {
  const asked = await client.post('/sign-up', { email, botToken: LOCAL_BOT_PASS_TOKEN });
  if (asked.status !== 200) throw new TypeError(`sign up answered ${String(asked.status)}`);
  const done = await client.post('/sign-up/complete', { token: readEmailedToken(app, email), password: TEST_PASSWORD, acceptLegalDocuments: true });
  if (done.status !== 200) throw new TypeError(`sign up completion answered ${String(done.status)} ${JSON.stringify(done.body)}`);
  return { testKey: String(done.body['testKey']) };
}

export async function signIn(client: AuthTestClient, email: string, password = TEST_PASSWORD): Promise<AuthResponse> {
  return client.post('/sign-in', { email, password, botToken: LOCAL_BOT_PASS_TOKEN });
}

// The current TOTP code for a secret, at the test clock.
export async function computeCurrentTOTP(app: TestApp, secret: string, stepOffset = 0): Promise<string> {
  return computeTOTPCode(secret, computeTOTPStep(app.clock.now()) + stepOffset);
}
