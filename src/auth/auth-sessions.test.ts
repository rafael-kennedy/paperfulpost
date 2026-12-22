// Breakage alarms for sessions after sign up: the second factor and its
// replay and failure caps, recovery codes, step-up and its shared limits,
// revocation on password reset, password change and email change, and
// closed accounts; the deletion markers of sessions and reset tokens.
import { describe, expect, it } from 'vitest';
import { useTestApp, type TestApp } from '@/test-utils/setup-app';
import {
  computeCurrentTOTP, createAuthTestClient, publishLegalDocuments, readEmailedToken, signIn, signUpThroughLink, TEST_PASSWORD, type AuthTestClient,
} from '@/test-utils/auth-client';
import { LOCAL_BOT_PASS_TOKEN } from '@/bot-check/bot-check-shared';
import {
  AUDIT_API_KEY_CREATED, AUDIT_EMAIL_CHANGE_STARTED, AUDIT_EMAIL_CHANGED, AUDIT_MFA_ENABLED, AUDIT_MFA_REMOVED, AUDIT_PASSWORD_CHANGED, AUDIT_PASSWORD_RESET,
  AUDIT_RECOVERY_CODE_USED, AUDIT_RECOVERY_CODES_REGENERATED, AUDIT_SECOND_FACTOR_FAILED, AUDIT_SECOND_FACTOR_PASSED, AUDIT_SIGN_UP_COMPLETED,
  AUDIT_SIGN_UP_EXISTING_EMAIL, AUDIT_SIGNED_IN, AUDIT_SIGNED_OUT, AUDIT_STEP_UP,
} from '@/audit/audit-shared';

const app = useTestApp();
const MINUTE = 60_000;

async function signedUp(target: TestApp, email: string): Promise<AuthTestClient> {
  await publishLegalDocuments(target);
  const client = createAuthTestClient(target);
  await signUpThroughLink(target, client, email);
  return client;
}

// Turns MFA on; returns the secret and the recovery codes.
async function enrollMFA(client: AuthTestClient): Promise<{ secret: string; recoveryCodes: string[] }> {
  const begun = await client.post('/mfa');
  const secret = String(begun.body['secret']);
  const confirmed = await client.post('/mfa/confirm', { code: await computeCurrentTOTP(app, secret) });
  expect(confirmed.status).toBe(200);
  return { secret, recoveryCodes: confirmed.body['recoveryCodes'] as string[] };
}

describe('second factor', () => {
  it('needs a TOTP code or an unused recovery code after the password, and takes each only once', async () => {
    const owner = await signedUp(app, 'mfa@example.com');
    const { secret, recoveryCodes } = await enrollMFA(owner);
    const used = await computeCurrentTOTP(app, secret);

    const partial = createAuthTestClient(app, '192.0.2.20');
    expect((await signIn(partial, 'mfa@example.com')).body).toEqual({ status: 'AUTH_STATUS_SECOND_FACTOR' });
    expect((await partial.get('/session')).body).toEqual({ error: 'ERR_NOT_SIGNED_IN' });
    // The code enrollment accepted cannot be used again.
    expect((await partial.post('/second-factor', { code: used })).body).toEqual({ error: 'ERR_SECOND_FACTOR_INVALID' });
    const before = partial.sessionToken();
    expect((await partial.post('/second-factor', { code: await computeCurrentTOTP(app, secret, 1) })).body).toEqual({ status: 'AUTH_STATUS_SIGNED_IN' });
    expect(partial.sessionToken()).not.toBe(before);
    expect((await partial.get('/session')).status).toBe(200);

    const recovery = createAuthTestClient(app, '192.0.2.21');
    await signIn(recovery, 'mfa@example.com');
    expect((await recovery.post('/second-factor', { recoveryCode: recoveryCodes[0] })).body).toEqual({ status: 'AUTH_STATUS_SIGNED_IN' });
    const reuse = createAuthTestClient(app, '192.0.2.22');
    await signIn(reuse, 'mfa@example.com');
    expect((await reuse.post('/second-factor', { recoveryCode: recoveryCodes[0] })).body).toEqual({ error: 'ERR_SECOND_FACTOR_INVALID' });
  });

  it('ends a sign-in after five wrong codes', async () => {
    const owner = await signedUp(app, 'five@example.com');
    const { secret } = await enrollMFA(owner);
    const wrong = (await computeCurrentTOTP(app, secret)) === '000000' ? '111111' : '000000';
    const guesser = createAuthTestClient(app, '192.0.2.30');
    await signIn(guesser, 'five@example.com');
    for (let attempt = 0; attempt < 5; attempt += 1) {
      expect((await guesser.post('/second-factor', { code: wrong })).body).toEqual({ error: 'ERR_SECOND_FACTOR_INVALID' });
    }
    expect((await guesser.post('/second-factor', { code: await computeCurrentTOTP(app, secret, 1) })).body).toEqual({ error: 'ERR_NOT_SIGNED_IN' });
  });
});

describe('step-up', () => {
  it('refuses a password change 11 minutes after sign in, allows it after the password is entered again, and then ends every session', async () => {
    const owner = await signedUp(app, 'step@example.com');
    const other = createAuthTestClient(app, '192.0.2.40');
    await signIn(other, 'step@example.com');
    app.clock.advance(11 * MINUTE);
    expect((await owner.post('/password', { password: 'a brand new password' })).body).toEqual({ error: 'ERR_STEP_UP_REQUIRED' });
    expect((await owner.post('/step-up', { password: TEST_PASSWORD })).status).toBe(200);
    expect((await owner.post('/password', { password: 'a brand new password' })).status).toBe(204);
    expect((await other.get('/session')).body).toEqual({ error: 'ERR_NOT_SIGNED_IN' });
    expect((await signIn(createAuthTestClient(app, '192.0.2.41'), 'step@example.com', 'a brand new password')).body).toEqual({ status: 'AUTH_STATUS_SIGNED_IN' });
  });

  it('counts wrong step-up passwords with sign in failures, and refuses the 21st in an hour even with the right password', async () => {
    const owner = await signedUp(app, 'guess@example.com');
    for (let attempt = 0; attempt < 20; attempt += 1) {
      // Four a minute stays under sign in's per-minute limits.
      if (attempt % 4 === 0) app.clock.advance(MINUTE);
      expect((await owner.post('/step-up', { password: `wrong password ${String(attempt)}` })).body).toEqual({ error: 'ERR_SIGN_IN_FAILED' });
    }
    app.clock.advance(MINUTE);
    expect((await owner.post('/step-up', { password: TEST_PASSWORD })).body).toEqual({ error: 'ERR_RATE_LIMITED' });
  });

  it('ends the session after five wrong step-up codes with MFA on', async () => {
    const owner = await signedUp(app, 'stepcode@example.com');
    const { secret } = await enrollMFA(owner);
    expect((await owner.post('/step-up', { password: TEST_PASSWORD })).body).toEqual({ error: 'ERR_STEP_UP_REQUIRED' });
    const wrong = (await computeCurrentTOTP(app, secret, 1)) === '000000' ? '111111' : '000000';
    for (let attempt = 0; attempt < 5; attempt += 1) await owner.post('/step-up', { code: wrong });
    expect((await owner.post('/step-up', { code: await computeCurrentTOTP(app, secret, 1) })).body).toEqual({ error: 'ERR_NOT_SIGNED_IN' });
  });
});

describe('recovery and changes', () => {
  // The deadlines pass deletes a session 7 days after its 7-day expiry and
  // a reset token a day after its 1-hour expiry; without these markers no
  // pass ever wakes for them.
  it('puts the daily deletion markers for a new session and a reset token before they commit', async () => {
    await signedUp(app, 'markers@example.com');
    expect([...app.deadlines.values.keys()]).toContain('due:2026-01-20T00');
    await createAuthTestClient(app, '192.0.2.64').post('/password-reset', { email: 'markers@example.com', botToken: LOCAL_BOT_PASS_TOKEN });
    expect([...app.deadlines.values.keys()].sort()).toEqual(['due:2026-01-07T00', 'due:2026-01-20T00']);
  });

  it('ends every session when a reset completes, and the old password stops working', async () => {
    const owner = await signedUp(app, 'reset@example.com');
    await createAuthTestClient(app, '192.0.2.60').post('/password-reset', { email: 'reset@example.com', botToken: LOCAL_BOT_PASS_TOKEN });
    const completed = await createAuthTestClient(app, '192.0.2.61').post('/password-reset/complete', { token: readEmailedToken(app, 'reset@example.com'), password: 'the reset password' });
    expect(completed.status).toBe(204);
    expect((await owner.get('/session')).body).toEqual({ error: 'ERR_NOT_SIGNED_IN' });
    expect((await signIn(createAuthTestClient(app, '192.0.2.62'), 'reset@example.com')).body).toEqual({ error: 'ERR_SIGN_IN_FAILED' });
    expect((await signIn(createAuthTestClient(app, '192.0.2.63'), 'reset@example.com', 'the reset password')).body).toEqual({ status: 'AUTH_STATUS_SIGNED_IN' });
  });

  it('changes the email only after a fresh step-up and the new address confirms, telling the old address', async () => {
    const owner = await signedUp(app, 'old@example.com');
    app.clock.advance(11 * MINUTE);
    expect((await owner.post('/email', { email: 'new@example.com' })).body).toEqual({ error: 'ERR_STEP_UP_REQUIRED' });
    await owner.post('/step-up', { password: TEST_PASSWORD });
    expect((await owner.post('/email', { email: 'new@example.com' })).status).toBe(200);
    expect(app.authEmail.sent.filter((email) => email.to === 'old@example.com').map((email) => email.template)).toContain('EMAIL_CHANGED_NOTICE');
    expect((await createAuthTestClient(app, '192.0.2.70').post('/email/confirm', { token: readEmailedToken(app, 'new@example.com') })).status).toBe(204);
    expect((await owner.get('/session')).body).toEqual({ error: 'ERR_NOT_SIGNED_IN' });
    expect((await signIn(createAuthTestClient(app, '192.0.2.71'), 'new@example.com')).body).toEqual({ status: 'AUTH_STATUS_SIGNED_IN' });
  });

  it('refuses sign in to a closing account as it refuses a wrong password', async () => {
    await signedUp(app, 'closing@example.com');
    await app.sql(`update accounts set close_state = 'closing', closing_at = now()`);
    expect((await signIn(createAuthTestClient(app, '192.0.2.80'), 'closing@example.com')).body).toEqual({ error: 'ERR_SIGN_IN_FAILED' });
  });

  it('sends at most five auth emails a minute from one connection', async () => {
    const owner = await signedUp(app, 'flood@example.com');
    app.authEmail.sent.length = 0;
    app.clock.advance(MINUTE);
    for (let round = 0; round < 3; round += 1) await owner.post('/email', { email: `flood${String(round)}@example.com` });
    expect(app.authEmail.sent).toHaveLength(5);
  });
});

describe('audit trail', () => {
  it('records every sign-in security event without the email address', async () => {
    const owner = await signedUp(app, 'trail@example.com');
    await createAuthTestClient(app, '192.0.2.90').post('/sign-up', { email: 'trail@example.com', botToken: LOCAL_BOT_PASS_TOKEN });
    const { secret } = await enrollMFA(owner);
    const { recoveryCodes } = (await owner.post('/mfa/recovery-codes')).body as { recoveryCodes: string[] };
    expect((await owner.post('/sign-out')).status).toBe(204);

    const recovering = createAuthTestClient(app, '192.0.2.91');
    await signIn(recovering, 'trail@example.com');
    await recovering.post('/second-factor', { code: '000000' === (await computeCurrentTOTP(app, secret, 1)) ? '111111' : '000000' });
    expect((await recovering.post('/second-factor', { recoveryCode: recoveryCodes[0] })).status).toBe(200);

    const current = createAuthTestClient(app, '192.0.2.92');
    await signIn(current, 'trail@example.com');
    expect((await current.post('/second-factor', { code: await computeCurrentTOTP(app, secret, 1) })).status).toBe(200);
    app.clock.advance(11 * MINUTE);
    expect((await current.post('/step-up', { code: await computeCurrentTOTP(app, secret) })).status).toBe(200);
    expect((await current.post('/mfa/remove')).status).toBe(204);
    expect((await current.post('/email', { email: 'trail2@example.com' })).status).toBe(200);
    expect((await createAuthTestClient(app, '192.0.2.93').post('/email/confirm', { token: readEmailedToken(app, 'trail2@example.com') })).status).toBe(204);

    const renamed = createAuthTestClient(app, '192.0.2.94');
    await signIn(renamed, 'trail2@example.com');
    expect((await renamed.post('/password', { password: 'another new password' })).status).toBe(204);
    await renamed.post('/password-reset', { email: 'trail2@example.com', botToken: LOCAL_BOT_PASS_TOKEN });
    expect((await renamed.post('/password-reset/complete', { token: readEmailedToken(app, 'trail2@example.com'), password: 'the reset password' })).status).toBe(204);

    const rows = await app.sql<{ action: string; row: string }>('select action, to_jsonb(audit_events)::text as row from audit_events');
    expect(new Set(rows.map((row) => row.action))).toEqual(new Set([
      AUDIT_SIGN_UP_COMPLETED, AUDIT_SIGN_UP_EXISTING_EMAIL, AUDIT_MFA_ENABLED, AUDIT_RECOVERY_CODES_REGENERATED, AUDIT_SIGNED_OUT, AUDIT_SIGNED_IN,
      AUDIT_SECOND_FACTOR_FAILED, AUDIT_RECOVERY_CODE_USED, AUDIT_SECOND_FACTOR_PASSED, AUDIT_STEP_UP, AUDIT_MFA_REMOVED, AUDIT_EMAIL_CHANGE_STARTED,
      AUDIT_EMAIL_CHANGED, AUDIT_PASSWORD_CHANGED, AUDIT_PASSWORD_RESET, AUDIT_API_KEY_CREATED,
    ]));
    expect(rows.filter((row) => row.row.includes('example.com'))).toEqual([]);
    // Every action a proved user took is theirs; the anonymous sign up
    // attempt and the key made inside sign up are the system's.
    const actors = await app.sql<{ action: string; actor_kind: string; actor_id: string | null }>(
      'select distinct action, actor_kind, actor_id from audit_events order by action');
    const userIDs = new Set((await app.sql<{ id: string }>('select id from account_users')).map((row) => row.id));
    expect(actors.filter((row) => row.actor_kind !== 'account_user' || row.actor_id === null || !userIDs.has(row.actor_id)).map((row) => `${row.action} ${row.actor_kind}`))
      .toEqual([`${AUDIT_API_KEY_CREATED} system`, `${AUDIT_SIGN_UP_EXISTING_EMAIL} system`]);
  });
});
