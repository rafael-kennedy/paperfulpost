// Breakage alarms for sign up by emailed link: no row before the link is
// used, no enumeration, no pre-hijacking, terms, DPA and AUP accepted
// together, Turnstile, the connection limit and the Origin check.
import { describe, expect, it } from 'vitest';
import { LOCAL_BOT_FAIL_TOKEN, LOCAL_BOT_PASS_TOKEN } from '@/bot-check/bot-check-shared';
import { TEST_ORIGINS, useTestApp } from '@/test-utils/setup-app';
import {
  createAuthTestClient, publishLegalDocuments, readEmailedToken, signIn, signUpThroughLink, TEST_PASSWORD,
} from '@/test-utils/auth-client';
import { createTestClient } from '@/test-utils/test-client';

const app = useTestApp();

async function countRows(table: string): Promise<number> {
  const [row] = await app.sql<{ count: number }>(`select count(*)::int as count from ${table}`);
  return row?.count ?? -1;
}

describe('sign up', () => {
  it('writes nothing until the link is used, then makes the account, its verified user, three acceptances, a working test key and a session', async () => {
    await publishLegalDocuments(app);
    const client = createAuthTestClient(app);
    const asked = await client.post('/sign-up', { email: 'Ada@Example.com', botToken: LOCAL_BOT_PASS_TOKEN });
    expect(asked).toEqual({ status: 200, body: { status: 'AUTH_STATUS_CHECK_EMAIL' } });
    expect([await countRows('accounts'), await countRows('account_users')]).toEqual([0, 0]);

    const done = await client.post('/sign-up/complete', { token: readEmailedToken(app, 'ada@example.com'), password: TEST_PASSWORD, acceptLegalDocuments: true });
    expect(done.status).toBe(200);
    const [user] = await app.sql<{ email: string; verified: boolean; kinds: string }>(`
      select u.email, u.email_verified_at is not null as verified,
        (select string_agg(d.kind, ',' order by d.kind) from legal_acceptances a join legal_documents d on d.id = a.document_id where a.account_id = u.account_id) as kinds
      from account_users u`);
    expect(user).toEqual({ email: 'ada@example.com', verified: true, kinds: 'aup,dpa,terms' });
    expect((await createTestClient(app, String(done.body['testKey'])).get('/v1/events')).status).toBe(200);
    expect((await client.get('/session')).body).toEqual({ email: 'ada@example.com', mfaEnabled: false, stepUpFresh: true });
  });

  it('answers sign up and reset the same for a registered and an unknown email, telling only the registered owner', async () => {
    await publishLegalDocuments(app);
    await signUpThroughLink(app, createAuthTestClient(app, '192.0.2.1'), 'known@example.com');
    app.authEmail.sent.length = 0;
    const answers = [];
    for (const [index, email] of ['known@example.com', 'unknown@example.com'].entries()) {
      const client = createAuthTestClient(app, `192.0.2.${String(10 + index)}`);
      answers.push([await client.post('/sign-up', { email, botToken: LOCAL_BOT_PASS_TOKEN }), await client.post('/password-reset', { email, botToken: LOCAL_BOT_PASS_TOKEN })]);
    }
    expect(answers[0]).toEqual(answers[1]);
    expect(app.authEmail.sent.map((email) => [email.to, email.template])).toEqual([
      ['known@example.com', 'EMAIL_ACCOUNT_EXISTS'], ['known@example.com', 'EMAIL_RESET_PASSWORD'], ['unknown@example.com', 'EMAIL_SIGN_UP_LINK'],
    ]);
    expect(await app.sql(`select 1 from audit_events where action = 'AUDIT_SIGN_UP_EXISTING_EMAIL'`)).toHaveLength(1);
  });

  it('answers a reset for a registered email before its email is sent, so the time tells nothing', async () => {
    await publishLegalDocuments(app);
    await signUpThroughLink(app, createAuthTestClient(app, '192.0.2.20'), 'timed@example.com');
    app.authEmail.sent.length = 0;
    const response = await app.auth.request(`${TEST_ORIGINS.app}/auth/api/password-reset`, {
      method: 'POST',
      headers: { origin: TEST_ORIGINS.app, 'cf-connecting-ip': '192.0.2.21', 'content-type': 'application/json' },
      body: JSON.stringify({ email: 'timed@example.com', botToken: LOCAL_BOT_PASS_TOKEN }),
    });
    expect(response.status).toBe(200);
    expect(app.authEmail.sent).toEqual([]);
    await app.settleAuthLater();
    expect(app.authEmail.sent.map((email) => email.template)).toEqual(['EMAIL_RESET_PASSWORD']);
  });

  it('lets only the owner of an address set its password, and uses each link once', async () => {
    await publishLegalDocuments(app);
    // Someone else asks for the owner's address: no row is written, and
    // the link goes only to the owner.
    await createAuthTestClient(app, '203.0.113.5').post('/sign-up', { email: 'owner@example.com', botToken: LOCAL_BOT_PASS_TOKEN });
    expect(await countRows('account_users')).toBe(0);
    const owner = createAuthTestClient(app);
    const token = readEmailedToken(app, 'owner@example.com');
    expect((await owner.post('/sign-up/complete', { token, password: TEST_PASSWORD, acceptLegalDocuments: true })).status).toBe(200);
    const again = await createAuthTestClient(app, '203.0.113.5').post('/sign-up/complete', { token, password: 'attacker chosen password', acceptLegalDocuments: true });
    expect([again.status, again.body]).toEqual([400, { error: 'ERR_LINK_INVALID' }]);
    expect((await signIn(createAuthTestClient(app, '203.0.113.6'), 'owner@example.com', 'attacker chosen password')).body).toEqual({ error: 'ERR_SIGN_IN_FAILED' });
    expect((await signIn(createAuthTestClient(app, '203.0.113.7'), 'owner@example.com')).body).toEqual({ status: 'AUTH_STATUS_SIGNED_IN' });
  });

  it('refuses an expired link, and a link without the legal documents box', async () => {
    await publishLegalDocuments(app);
    const client = createAuthTestClient(app);
    await client.post('/sign-up', { email: 'late@example.com', botToken: LOCAL_BOT_PASS_TOKEN });
    const token = readEmailedToken(app, 'late@example.com');
    expect((await client.post('/sign-up/complete', { token, password: TEST_PASSWORD })).body).toEqual({ error: 'ERR_INVALID_REQUEST' });
    app.clock.advance(31 * 60 * 1000);
    expect((await client.post('/sign-up/complete', { token, password: TEST_PASSWORD, acceptLegalDocuments: true })).body).toEqual({ error: 'ERR_LINK_INVALID' });
  });

  it('stays shut while any of terms, DPA and AUP has no version in effect', async () => {
    await publishLegalDocuments(app);
    const client = createAuthTestClient(app);
    await client.post('/sign-up', { email: 'early@example.com', botToken: LOCAL_BOT_PASS_TOKEN });
    const token = readEmailedToken(app, 'early@example.com');
    await app.sql(`delete from legal_documents where kind = 'dpa'`);
    expect((await client.post('/sign-up/complete', { token, password: TEST_PASSWORD, acceptLegalDocuments: true })).body).toEqual({ error: 'ERR_TERMS_UNAVAILABLE' });
    expect((await client.get('/config')).body).toMatchObject({ signUpOpen: false });
    expect((await createAuthTestClient(app, '192.0.2.99').post('/sign-up', { email: 'other@example.com', botToken: LOCAL_BOT_PASS_TOKEN })).body)
      .toEqual({ error: 'ERR_TERMS_UNAVAILABLE' });
    expect(await countRows('accounts')).toBe(0);
  });

  it('refuses a failed bot check, a third sign up a minute from one connection, and a POST from another origin', async () => {
    await publishLegalDocuments(app);
    const client = createAuthTestClient(app);
    expect((await client.post('/sign-up', { email: 'bot@example.com', botToken: LOCAL_BOT_FAIL_TOKEN })).body).toEqual({ error: 'ERR_BOT_CHECK_FAILED' });
    expect((await client.post('/sign-up', { email: 'second@example.com', botToken: LOCAL_BOT_PASS_TOKEN })).status).toBe(200);
    expect((await client.post('/sign-up', { email: 'third@example.com', botToken: LOCAL_BOT_PASS_TOKEN })).body).toEqual({ error: 'ERR_RATE_LIMITED' });
    expect(app.authEmail.sent.map((email) => email.to)).toEqual(['second@example.com']);
    const forged = await createAuthTestClient(app, '192.0.2.50').post('/sign-up', { email: 'csrf@example.com', botToken: LOCAL_BOT_PASS_TOKEN }, { origin: 'https://evil.example' });
    expect([forged.status, forged.body]).toEqual([403, { error: 'ERR_CSRF_REJECTED' }]);
  });
});
