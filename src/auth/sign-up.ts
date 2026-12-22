// Sign up by sealed email link. The form takes only an email and writes
// no row: the link carries the email and its expiry sealed under
// SIGNUP_LINK_KEY, and the password is chosen only when the link is
// opened. So nobody can claim an address before its owner, and a
// registered email gets the same answer (an account exists notice
// instead of the link).
import { sql } from 'drizzle-orm';
import { z } from 'zod';
import { API_KEY_PREFIXES } from '@/accounts/accounts-shared';
import { computeHMAC, createPublicID, generateRandomToken, hashPassword, openSealedText, sealText } from '@/crypto/crypto-contract';
import { createAppError } from '@/errors/app-error';
import { enforceRateLimit, RATE_LIMIT_RULES } from '@/rate-limits/rate-limits-contract';
import { buildAuthLink, callAuthFunction, callAuthWriteFunction, type AuthDeps } from '@/auth/auth-context';
import { createSessionToken } from '@/auth/auth-sessions';
import { readSignUpLink, type AuthConfig, type completeSignUpRequestSchema, type signUpRequestSchema } from '@/auth/auth-shared';
import { sendAuthEmail } from '@/auth/send-auth-email';

const SIGN_UP_LINK_MS = 30 * 60 * 1000;
const SIGN_UP_PURPOSE = 'sign_up';

const legalDocumentRowSchema = z.object({ id: z.string(), kind: z.enum(['terms', 'dpa', 'aup']), url: z.string() });

export async function readAuthConfig(deps: Pick<AuthDeps, 'database' | 'clock' | 'turnstileSiteKey'>): Promise<AuthConfig> {
  const documents = await callAuthFunction(deps, sql`select * from auth_current_documents()`, legalDocumentRowSchema);
  return {
    turnstileSiteKey: deps.turnstileSiteKey,
    signUpOpen: documents.length === 3,
    legalDocuments: documents.map((document) => ({ kind: document.kind, url: document.url })),
  };
}

export async function requestSignUp(deps: AuthDeps, request: { readonly ip: string; readonly body: z.infer<typeof signUpRequestSchema> }): Promise<void> {
  const { ip, body } = request;
  await enforceRateLimit(deps.rateLimiter, RATE_LIMIT_RULES.RL_SIGN_UP_IP, ip);
  if (!(await deps.botCheck.verify(body.botToken, ip))) throw createAppError('ERR_BOT_CHECK_FAILED');
  if (!(await readAuthConfig(deps)).signUpOpen) throw createAppError('ERR_TERMS_UNAVAILABLE');
  const [row] = await callAuthFunction(deps, sql`select auth_note_sign_up(${body.email}) as registered`, z.object({ registered: z.boolean() }));
  if (row?.registered === true) {
    await sendAuthEmail(deps, { to: body.email, ip, content: { template: 'EMAIL_ACCOUNT_EXISTS', link: `${deps.appOrigin}/auth/sign-in` } });
    return;
  }
  const sealed = await sealText(deps.secrets.signUpLinkKey, SIGN_UP_PURPOSE, JSON.stringify({ email: body.email, expiresAt: deps.clock.now().getTime() + SIGN_UP_LINK_MS }));
  await sendAuthEmail(deps, { to: body.email, ip, content: { template: 'EMAIL_SIGN_UP_LINK', link: buildAuthLink(deps, 'complete-sign-up', sealed) } });
}

async function openSignUpLink(deps: Pick<AuthDeps, 'secrets' | 'clock'>, token: string): Promise<string> {
  const opened = await openSealedText(deps.secrets.signUpLinkKey, SIGN_UP_PURPOSE, token);
  const link = opened === null ? null : readSignUpLink(opened);
  if (link === null || link.expiresAt <= deps.clock.now().getTime()) throw createAppError('ERR_LINK_INVALID');
  return link.email;
}

// Creates the account, its user, the three acceptances, a test key and a
// session in one transaction. Returns the test key, shown once, and the
// session token for the cookie.
export async function completeSignUp(
  deps: AuthDeps,
  request: { readonly ip: string; readonly body: z.infer<typeof completeSignUpRequestSchema> },
): Promise<{ readonly testKey: string; readonly sessionToken: string }> {
  await enforceRateLimit(deps.rateLimiter, RATE_LIMIT_RULES.RL_EMAIL_LINK, request.ip);
  const email = await openSignUpLink(deps, request.body.token);
  const passwordHash = await hashPassword(request.body.password, deps.secrets.passwordPepper);
  const accountID = createPublicID('acct');
  const { indexKeyWrapped } = await deps.vault.createAccountIndexKey(accountID);
  const testKey = `${API_KEY_PREFIXES.test}${generateRandomToken()}`;
  const keyHMAC = await computeHMAC(deps.secrets.apiKeyPepper, testKey);
  const session = await createSessionToken(deps);
  await callAuthWriteFunction(deps, {
    query: sql`select auth_complete_sign_up(${email}, ${passwordHash}, ${accountID}, ${indexKeyWrapped}, ${keyHMAC}, ${testKey.slice(-4)}, ${session.tokenHMAC}) as user_id`,
    schema: z.object({ user_id: z.string() }),
    writes: 'session',
  });
  return { testKey, sessionToken: session.token };
}
