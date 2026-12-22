// Password reset, and the signed-in user's own credentials: password,
// email and MFA. Every change but MFA setup needs a step-up within 10
// minutes (the database checks it), and a password reset, password change
// or email change ends every session of the user.
import { sql } from 'drizzle-orm';
import { z } from 'zod';
import { generateRandomToken, generateRecoveryCode, hashPassword, openSealedText, sealText } from '@/crypto/crypto-contract';
import { createAppError } from '@/errors/app-error';
import { logDebugCause, logEvent } from '@/logging/logging-contract';
import { enforceRateLimit, RATE_LIMIT_RULES } from '@/rate-limits/rate-limits-contract';
import {
  buildAuthLink, callAuthFunction, callAuthWriteFunction, computeEmailTokenHMAC, computeRecoveryCodeHMAC, runAuthCall, type AuthDeps,
} from '@/auth/auth-context';
import { createSessionToken, requireSignedIn } from '@/auth/auth-sessions';
import type {
  changeEmailRequestSchema, changePasswordRequestSchema, linkRequestSchema, resetCompleteRequestSchema, resetRequestSchema, totpConfirmRequestSchema,
} from '@/auth/auth-shared';
import { sendAuthEmail } from '@/auth/send-auth-email';

const CHANGE_EMAIL_PURPOSE = 'change_email';
const RECOVERY_CODE_COUNT = 10;
const TOTP_ISSUER = 'paperfulpost';

// The same answer, in the same time, whether or not the email has an
// account: both run the same database call, and the email is sent after
// the response. A failed send is logged; the user can ask again.
export async function requestPasswordReset(deps: AuthDeps, request: { readonly ip: string; readonly body: z.infer<typeof resetRequestSchema> }): Promise<void> {
  const { ip, body } = request;
  await enforceRateLimit(deps.rateLimiter, RATE_LIMIT_RULES.RL_RESET_IP, ip);
  if (!(await deps.botCheck.verify(body.botToken, ip))) throw createAppError('ERR_BOT_CHECK_FAILED');
  const token = generateRandomToken();
  const tokenHMAC = await computeEmailTokenHMAC(deps, 'reset', token);
  const [row] = await callAuthWriteFunction(deps, {
    query: sql`select auth_request_password_reset(${body.email}, ${tokenHMAC}) as issued`, schema: z.object({ issued: z.boolean() }), writes: 'email_token',
  });
  if (row?.issued !== true) return;
  deps.runAfterResponse(async () => {
    try {
      await sendAuthEmail(deps, { to: body.email, ip, content: { template: 'EMAIL_RESET_PASSWORD', link: buildAuthLink(deps, 'reset-password', token) } });
    } catch (error) {
      logEvent({ level: 'error', code: 'ERR_INTERNAL', path: '/auth/password-reset' });
      logDebugCause(error);
    }
  });
}

export async function completePasswordReset(deps: AuthDeps, request: { readonly ip: string; readonly body: z.infer<typeof resetCompleteRequestSchema> }): Promise<void> {
  await enforceRateLimit(deps.rateLimiter, RATE_LIMIT_RULES.RL_EMAIL_LINK, request.ip);
  const tokenHMAC = await computeEmailTokenHMAC(deps, 'reset', request.body.token);
  const passwordHash = await hashPassword(request.body.password, deps.secrets.passwordPepper);
  await runAuthCall(deps, sql`select auth_complete_password_reset(${tokenHMAC}, ${passwordHash})`);
}

export async function changePassword(
  deps: AuthDeps,
  request: { readonly sessionToken: string | null; readonly body: z.infer<typeof changePasswordRequestSchema> },
): Promise<void> {
  const state = await requireSignedIn(deps, request.sessionToken);
  const passwordHash = await hashPassword(request.body.password, deps.secrets.passwordPepper);
  await callAuthFunction(deps, sql`select auth_change_password(${state.tokenHMAC}, ${passwordHash}) as email`, z.object({ email: z.string() }));
}

// The new address gets a confirm link; the current one is told.
export async function startEmailChange(
  deps: AuthDeps,
  request: { readonly ip: string; readonly sessionToken: string | null; readonly body: z.infer<typeof changeEmailRequestSchema> },
): Promise<void> {
  const state = await requireSignedIn(deps, request.sessionToken);
  const token = generateRandomToken();
  const tokenHMAC = await computeEmailTokenHMAC(deps, 'change_email', token);
  const sealed = await sealText(deps.secrets.signUpLinkKey, CHANGE_EMAIL_PURPOSE, request.body.email);
  const [row] = await callAuthWriteFunction(deps, {
    query: sql`select auth_start_email_change(${state.tokenHMAC}, ${tokenHMAC}, ${sealed}) as email`, schema: z.object({ email: z.string() }), writes: 'email_token',
  });
  await sendAuthEmail(deps, {
    to: request.body.email, ip: request.ip, content: { template: 'EMAIL_CHANGE_CONFIRM', link: buildAuthLink(deps, 'confirm-email-change', token) },
  });
  await sendAuthEmail(deps, { to: row?.email ?? state.email, ip: request.ip, content: { template: 'EMAIL_CHANGED_NOTICE' } });
}

export async function confirmEmailChange(deps: AuthDeps, request: { readonly ip: string; readonly body: z.infer<typeof linkRequestSchema> }): Promise<void> {
  await enforceRateLimit(deps.rateLimiter, RATE_LIMIT_RULES.RL_EMAIL_LINK, request.ip);
  const tokenHMAC = await computeEmailTokenHMAC(deps, 'change_email', request.body.token);
  const [row] = await callAuthFunction(deps, sql`select auth_read_email_change(${tokenHMAC}) as sealed`, z.object({ sealed: z.string() }));
  const email = row === undefined ? null : await openSealedText(deps.secrets.signUpLinkKey, CHANGE_EMAIL_PURPOSE, row.sealed);
  if (email === null) throw createAppError('ERR_LINK_INVALID');
  await runAuthCall(deps, sql`select auth_confirm_email_change(${tokenHMAC}, ${email})`);
}

// A new secret, pending until a code from it is confirmed. The secret is
// shown this once, for the authenticator app.
export async function beginMFA(deps: AuthDeps, sessionToken: string | null): Promise<{ readonly secret: string; readonly otpauthURL: string }> {
  const state = await requireSignedIn(deps, sessionToken);
  if (state.mfa_enabled) throw createAppError('ERR_MFA_STATE_INVALID');
  const issued = await deps.vault.issueTOTPSecret(state.user_id);
  await runAuthCall(deps, sql`select auth_begin_mfa(${state.tokenHMAC}, ${issued.secretSealed}, ${issued.keyVersion})`);
  const label = encodeURIComponent(`${TOTP_ISSUER}:${state.email}`);
  return { secret: issued.secret, otpauthURL: `otpauth://totp/${label}?secret=${issued.secret}&issuer=${TOTP_ISSUER}` };
}

async function createRecoveryCodes(deps: AuthDeps, userID: string): Promise<{ readonly codes: string[]; readonly hmacs: string[] }> {
  const codes = Array.from({ length: RECOVERY_CODE_COUNT }, () => generateRecoveryCode());
  return { codes, hmacs: await Promise.all(codes.map(async (code) => computeRecoveryCodeHMAC(deps, userID, code))) };
}

function toTextArray(values: readonly string[]): string {
  return `{${values.join(',')}}`;
}

// Turns MFA on with the recovery codes, shown once; the session token
// rotates and counts as stepped up.
export async function confirmMFA(
  deps: AuthDeps,
  request: { readonly sessionToken: string | null; readonly body: z.infer<typeof totpConfirmRequestSchema> },
): Promise<{ readonly recoveryCodes: string[]; readonly sessionToken: string }> {
  const state = await requireSignedIn(deps, request.sessionToken);
  if (!state.mfa_pending || state.mfa_secret_sealed === null || state.mfa_key_version === null) throw createAppError('ERR_MFA_STATE_INVALID');
  const step = await deps.vault.verifyTOTP({
    userID: state.user_id, secretSealed: state.mfa_secret_sealed, keyVersion: state.mfa_key_version, code: request.body.code,
    at: deps.clock.now().toISOString(), lastStep: null,
  });
  if (step === null) throw createAppError('ERR_SECOND_FACTOR_INVALID');
  const recovery = await createRecoveryCodes(deps, state.user_id);
  const next = await createSessionToken(deps);
  await runAuthCall(deps, sql`select auth_confirm_mfa(${state.tokenHMAC}, ${next.tokenHMAC}, ${step}, ${toTextArray(recovery.hmacs)}::text[])`);
  return { recoveryCodes: recovery.codes, sessionToken: next.token };
}

export async function removeMFA(deps: AuthDeps, sessionToken: string | null): Promise<void> {
  const state = await requireSignedIn(deps, sessionToken);
  await runAuthCall(deps, sql`select auth_remove_mfa(${state.tokenHMAC})`);
}

export async function regenerateRecoveryCodes(deps: AuthDeps, sessionToken: string | null): Promise<string[]> {
  const state = await requireSignedIn(deps, sessionToken);
  const recovery = await createRecoveryCodes(deps, state.user_id);
  await runAuthCall(deps, sql`select auth_regenerate_recovery_codes(${state.tokenHMAC}, ${toTextArray(recovery.hmacs)}::text[])`);
  return recovery.codes;
}
