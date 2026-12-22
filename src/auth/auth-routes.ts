// The auth Worker's calls under /auth/api/: HTTP in, the session cookie,
// HTTP out. What each call means lives in sign-up.ts, auth-sessions.ts
// and account-security.ts.
import { Hono, type Context } from 'hono';
import type { z } from 'zod';
import { clearSessionToken, readSessionToken, validateRequest, writeSessionToken } from '@/http/http-contract';
import {
  beginMFA, changePassword, completePasswordReset, confirmEmailChange, confirmMFA, regenerateRecoveryCodes, removeMFA, requestPasswordReset,
  startEmailChange,
} from '@/auth/account-security';
import type { AuthDeps } from '@/auth/auth-context';
import { passSecondFactor, requireSignedIn, signIn, signOut, stepUp } from '@/auth/auth-sessions';
import {
  AUTH_STATUS_CHECK_EMAIL, AUTH_STATUS_SIGNED_IN, changeEmailRequestSchema, changePasswordRequestSchema, completeSignUpRequestSchema, linkRequestSchema,
  resetCompleteRequestSchema, resetRequestSchema, secondFactorRequestSchema, signInRequestSchema, signUpRequestSchema, stepUpRequestSchema,
  mfaBeginSchema, recoveryCodesSchema, sessionSchema, totpConfirmRequestSchema,
} from '@/auth/auth-shared';
import { completeSignUp, readAuthConfig, requestSignUp } from '@/auth/sign-up';

const STEP_UP_FRESH_MS = 10 * 60 * 1000;

export type AuthHonoEnv = { Variables: { deps: AuthDeps } };
type AuthContext = Context<AuthHonoEnv>;

function readIP(c: AuthContext): string {
  return c.req.header('cf-connecting-ip') ?? 'unknown';
}

function readToken(c: AuthContext): string | null {
  return readSessionToken(c, c.var.deps.appEnv);
}

export function createAuthRoutes() {
  const routes = new Hono<AuthHonoEnv>();

  routes.get('/config', async (c) => c.json(await readAuthConfig(c.var.deps)));

  routes.get('/session', async (c) => {
    const state = await requireSignedIn(c.var.deps, readToken(c));
    const stepUpFresh = state.step_up_at !== null && c.var.deps.clock.now().getTime() - state.step_up_at.getTime() < STEP_UP_FRESH_MS;
    return c.json({ email: state.email, mfaEnabled: state.mfa_enabled, stepUpFresh } satisfies z.infer<typeof sessionSchema>);
  });

  routes.post('/sign-up', validateRequest('json', signUpRequestSchema), async (c) => {
    await requestSignUp(c.var.deps, { ip: readIP(c), body: c.req.valid('json') });
    return c.json({ status: AUTH_STATUS_CHECK_EMAIL });
  });

  routes.post('/sign-up/complete', validateRequest('json', completeSignUpRequestSchema), async (c) => {
    const done = await completeSignUp(c.var.deps, { ip: readIP(c), body: c.req.valid('json') });
    writeSessionToken(c, c.var.deps.appEnv, done.sessionToken);
    return c.json({ status: AUTH_STATUS_SIGNED_IN, testKey: done.testKey });
  });

  routes.post('/sign-in', validateRequest('json', signInRequestSchema), async (c) => {
    const done = await signIn(c.var.deps, { ip: readIP(c), body: c.req.valid('json') });
    writeSessionToken(c, c.var.deps.appEnv, done.sessionToken);
    return c.json({ status: done.status });
  });

  routes.post('/second-factor', validateRequest('json', secondFactorRequestSchema), async (c) => {
    const token = await passSecondFactor(c.var.deps, { sessionToken: readToken(c), body: c.req.valid('json') });
    writeSessionToken(c, c.var.deps.appEnv, token);
    return c.json({ status: AUTH_STATUS_SIGNED_IN });
  });

  routes.post('/step-up', validateRequest('json', stepUpRequestSchema), async (c) => {
    const token = await stepUp(c.var.deps, { ip: readIP(c), sessionToken: readToken(c), body: c.req.valid('json') });
    if (token !== null) writeSessionToken(c, c.var.deps.appEnv, token);
    return c.json({ status: AUTH_STATUS_SIGNED_IN });
  });

  routes.post('/sign-out', async (c) => {
    await signOut(c.var.deps, readToken(c));
    clearSessionToken(c, c.var.deps.appEnv);
    return c.body(null, 204);
  });

  routes.post('/password-reset', validateRequest('json', resetRequestSchema), async (c) => {
    await requestPasswordReset(c.var.deps, { ip: readIP(c), body: c.req.valid('json') });
    return c.json({ status: AUTH_STATUS_CHECK_EMAIL });
  });

  routes.post('/password-reset/complete', validateRequest('json', resetCompleteRequestSchema), async (c) => {
    await completePasswordReset(c.var.deps, { ip: readIP(c), body: c.req.valid('json') });
    clearSessionToken(c, c.var.deps.appEnv);
    return c.body(null, 204);
  });

  routes.post('/password', validateRequest('json', changePasswordRequestSchema), async (c) => {
    await changePassword(c.var.deps, { sessionToken: readToken(c), body: c.req.valid('json') });
    clearSessionToken(c, c.var.deps.appEnv);
    return c.body(null, 204);
  });

  routes.post('/email', validateRequest('json', changeEmailRequestSchema), async (c) => {
    await startEmailChange(c.var.deps, { ip: readIP(c), sessionToken: readToken(c), body: c.req.valid('json') });
    return c.json({ status: AUTH_STATUS_CHECK_EMAIL });
  });

  routes.post('/email/confirm', validateRequest('json', linkRequestSchema), async (c) => {
    await confirmEmailChange(c.var.deps, { ip: readIP(c), body: c.req.valid('json') });
    clearSessionToken(c, c.var.deps.appEnv);
    return c.body(null, 204);
  });

  routes.post('/mfa', async (c) => c.json(await beginMFA(c.var.deps, readToken(c)) satisfies z.infer<typeof mfaBeginSchema>));

  routes.post('/mfa/confirm', validateRequest('json', totpConfirmRequestSchema), async (c) => {
    const done = await confirmMFA(c.var.deps, { sessionToken: readToken(c), body: c.req.valid('json') });
    writeSessionToken(c, c.var.deps.appEnv, done.sessionToken);
    return c.json({ recoveryCodes: done.recoveryCodes } satisfies z.infer<typeof recoveryCodesSchema>);
  });

  routes.post('/mfa/remove', async (c) => {
    await removeMFA(c.var.deps, readToken(c));
    return c.body(null, 204);
  });

  routes.post('/mfa/recovery-codes', async (c) => c.json({ recoveryCodes: await regenerateRecoveryCodes(c.var.deps, readToken(c)) } satisfies z.infer<typeof recoveryCodesSchema>));

  return routes;
}
