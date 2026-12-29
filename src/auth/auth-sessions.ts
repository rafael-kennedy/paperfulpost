// Sign in, the second factor, step-up and sign out. A password is checked
// here (the database cannot); a TOTP code is checked by the vault, which
// alone can open the secret. A wrong password costs the same time for an
// unknown email, and both answer ERR_SIGN_IN_FAILED.
import { sql } from 'drizzle-orm';
import { z } from 'zod';
import { burnPasswordTime, generateRandomToken, verifyPassword } from '@/crypto/crypto-contract';
import { createAppError } from '@/errors/app-error';
import { computeSessionHMAC } from '@/http/http-contract';
import { enforceRateLimit, RATE_LIMIT_RULES } from '@/rate-limits/rate-limits-contract';
import {
  callAuthFunction, callAuthWriteFunction, computeLimitKey, computeRecoveryCodeHMAC, runAuthCall, type AuthDeps,
} from '@/auth/auth-context';
import { AUTH_STATUS_SECOND_FACTOR, AUTH_STATUS_SIGNED_IN, type AuthStatus } from '@/auth/auth-shared';
import type { secondFactorRequestSchema, signInRequestSchema, stepUpRequestSchema } from '@/auth/auth-shared';

// Hourly caps per user: past 20 wrong passwords, step-up refuses (sign in
// already needs Turnstile every time); past 10 wrong codes, the second
// factor refuses from any session.
const PASSWORD_FAILURE_CAP = 20;
const SECOND_FACTOR_FAILURE_CAP = 10;

type SessionDeps = Pick<AuthDeps, 'database' | 'clock' | 'vault' | 'secrets' | 'rateLimiter' | 'botCheck' | 'deadlines'>;

const sessionStateSchema = z.object({
  user_id: z.string(),
  account_id: z.string(),
  email: z.string(),
  mfa_enabled: z.boolean(),
  mfa_pending: z.boolean(),
  second_factor_done: z.boolean(),
  mfa_secret_sealed: z.string().nullable(),
  mfa_key_version: z.number().nullable(),
  mfa_last_step: z.coerce.number().nullable(),
  password_hash: z.string(),
  password_failures: z.number(),
  second_factor_failures: z.number(),
  step_up_at: z.coerce.date().nullable(),
});
export type SessionState = z.infer<typeof sessionStateSchema> & { readonly tokenHMAC: string };

// The session behind a cookie token, or null; pushes a signed-in
// session's idle expiry.
async function readSessionState(deps: Pick<AuthDeps, 'database' | 'clock' | 'secrets'>, token: string | null): Promise<SessionState | null> {
  if (token === null) return null;
  const tokenHMAC = await computeSessionHMAC(deps.secrets.sessionPepper, token);
  const [row] = await callAuthFunction(deps, sql`select * from auth_session_state(${tokenHMAC})`, sessionStateSchema);
  return row === undefined ? null : { ...row, tokenHMAC };
}

// A session past its second factor, or ERR_NOT_SIGNED_IN.
export async function requireSignedIn(deps: Pick<AuthDeps, 'database' | 'clock' | 'secrets'>, token: string | null): Promise<SessionState> {
  const state = await readSessionState(deps, token);
  if (state === null || !state.second_factor_done) throw createAppError('ERR_NOT_SIGNED_IN');
  return state;
}

// A new session token and its HMAC; the cookie gets the token only once
// the database accepted the HMAC.
export async function createSessionToken(deps: Pick<AuthDeps, 'secrets'>): Promise<{ readonly token: string; readonly tokenHMAC: string }> {
  const token = generateRandomToken();
  return { token, tokenHMAC: await computeSessionHMAC(deps.secrets.sessionPepper, token) };
}

// The /24 (IPv4) or /48 (IPv6) a connection is in, so the per-email limit
// stops one network guessing without locking the user out from another.
function readSourceNetwork(ip: string): string {
  if (ip.includes(':')) return ip.split(':').slice(0, 3).join(':');
  return ip.split('.').slice(0, 3).join('.');
}

// Sign in's two limits, which every step-up password passes too.
async function enforcePasswordLimits(deps: Pick<AuthDeps, 'rateLimiter' | 'secrets'>, ip: string, email: string): Promise<void> {
  await enforceRateLimit(deps.rateLimiter, RATE_LIMIT_RULES.RL_SIGN_IN_IP, ip);
  await enforceRateLimit(deps.rateLimiter, RATE_LIMIT_RULES.RL_SIGN_IN_EMAIL, await computeLimitKey(deps, `sign_in:${email}:${readSourceNetwork(ip)}`));
}

async function recordPasswordFailure(deps: Pick<AuthDeps, 'database' | 'clock'>, userID: string): Promise<void> {
  await callAuthFunction(deps, sql`select auth_record_password_failure(${userID}) as failures`, z.object({ failures: z.number() }));
}

const signInRecordSchema = z.object({ user_id: z.string(), password_hash: z.string(), mfa_enabled: z.boolean(), password_failures: z.number() });

export async function signIn(
  deps: SessionDeps,
  request: { readonly ip: string; readonly body: z.infer<typeof signInRequestSchema> },
): Promise<{ readonly status: AuthStatus; readonly sessionToken: string }> {
  const { ip, body } = request;
  await enforcePasswordLimits(deps, ip, body.email);
  if (!(await deps.botCheck.verify(body.botToken, ip))) throw createAppError('ERR_BOT_CHECK_FAILED');
  const [record] = await callAuthFunction(deps, sql`select * from auth_sign_in_record(${body.email})`, signInRecordSchema);
  if (record === undefined) {
    await burnPasswordTime(body.password, deps.secrets.passwordPepper);
    throw createAppError('ERR_SIGN_IN_FAILED');
  }
  if (!(await verifyPassword(body.password, deps.secrets.passwordPepper, record.password_hash))) {
    await recordPasswordFailure(deps, record.user_id);
    throw createAppError('ERR_SIGN_IN_FAILED');
  }
  const session = await createSessionToken(deps);
  await callAuthWriteFunction(deps, { query: sql`select auth_start_session(${record.user_id}, ${session.tokenHMAC}) as id`, schema: z.object({ id: z.string() }), writes: 'session' });
  return { status: record.mfa_enabled ? AUTH_STATUS_SECOND_FACTOR : AUTH_STATUS_SIGNED_IN, sessionToken: session.token };
}

async function failSecondFactor(deps: Pick<AuthDeps, 'database' | 'clock'>, state: SessionState): Promise<never> {
  await callAuthFunction(deps, sql`select auth_record_second_factor_failure(${state.tokenHMAC}) as failures`, z.object({ failures: z.number() }));
  throw createAppError('ERR_SECOND_FACTOR_INVALID');
}

// A TOTP code against the user's sealed secret; on success the token
// rotates and the new one is returned.
async function passTOTP(deps: SessionDeps, state: SessionState, code: string): Promise<string> {
  if (!state.mfa_enabled || state.mfa_secret_sealed === null || state.mfa_key_version === null) throw createAppError('ERR_MFA_STATE_INVALID');
  if (state.second_factor_failures >= SECOND_FACTOR_FAILURE_CAP) throw createAppError('ERR_RATE_LIMITED');
  const step = await deps.vault.verifyTOTP({
    userID: state.user_id, secretSealed: state.mfa_secret_sealed, keyVersion: state.mfa_key_version, code,
    at: deps.clock.now().toISOString(), lastStep: state.mfa_last_step,
  });
  if (step === null) return failSecondFactor(deps, state);
  const next = await createSessionToken(deps);
  await runAuthCall(deps, sql`select auth_complete_second_factor(${state.tokenHMAC}, ${next.tokenHMAC}, ${step})`);
  return next.token;
}

async function passRecoveryCode(deps: SessionDeps, state: SessionState, code: string): Promise<string> {
  if (!state.mfa_enabled) throw createAppError('ERR_MFA_STATE_INVALID');
  if (state.second_factor_failures >= SECOND_FACTOR_FAILURE_CAP) throw createAppError('ERR_RATE_LIMITED');
  const codeHMAC = await computeRecoveryCodeHMAC(deps, state.user_id, code);
  const next = await createSessionToken(deps);
  const [row] = await callAuthFunction(deps, sql`select auth_use_recovery_code(${state.tokenHMAC}, ${codeHMAC}, ${next.tokenHMAC}) as used`, z.object({ used: z.boolean() }));
  if (row?.used !== true) return failSecondFactor(deps, state);
  return next.token;
}

// The second factor after a password; returns the rotated session token.
export async function passSecondFactor(
  deps: SessionDeps,
  request: { readonly sessionToken: string | null; readonly body: z.infer<typeof secondFactorRequestSchema> },
): Promise<string> {
  const state = await readSessionState(deps, request.sessionToken);
  if (state === null) throw createAppError('ERR_NOT_SIGNED_IN');
  if ('recoveryCode' in request.body) return passRecoveryCode(deps, state, request.body.recoveryCode);
  return passTOTP(deps, state, request.body.code);
}

// Step-up: the password for a user without MFA, a TOTP code with MFA on.
// It shares sign in's limits and its hourly failure counter. Returns the
// rotated token after a TOTP code, else null.
export async function stepUp(
  deps: SessionDeps,
  request: { readonly ip: string; readonly sessionToken: string | null; readonly body: z.infer<typeof stepUpRequestSchema> },
): Promise<string | null> {
  const state = await requireSignedIn(deps, request.sessionToken);
  if ('code' in request.body) return passTOTP(deps, state, request.body.code);
  if (state.mfa_enabled) throw createAppError('ERR_STEP_UP_REQUIRED');
  await enforcePasswordLimits(deps, request.ip, state.email);
  if (state.password_failures >= PASSWORD_FAILURE_CAP) throw createAppError('ERR_RATE_LIMITED');
  if (!(await verifyPassword(request.body.password, deps.secrets.passwordPepper, state.password_hash))) {
    await recordPasswordFailure(deps, state.user_id);
    throw createAppError('ERR_SIGN_IN_FAILED');
  }
  await runAuthCall(deps, sql`select auth_record_step_up(${state.tokenHMAC})`);
  return null;
}

export async function signOut(deps: Pick<AuthDeps, 'database' | 'clock' | 'secrets'>, sessionToken: string | null): Promise<void> {
  if (sessionToken === null) return;
  const tokenHMAC = await computeSessionHMAC(deps.secrets.sessionPepper, sessionToken);
  await runAuthCall(deps, sql`select auth_sign_out(${tokenHMAC})`);
}
