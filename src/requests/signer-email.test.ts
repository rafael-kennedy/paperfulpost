// The signer email of a delivery: "email" create. Breaks when test mode
// can send mail to anyone but the account's own address, when a test email
// is not marked as one, when the signer link reaches a subject, when the
// caller's text reaches an email as markup or a link, or when one
// account's spent signer email share refuses after charging or stops
// another account's email.
import { describe, expect, it } from 'vitest';
import { accountUsersTable } from '@/auth/auth-schema';
import { generateAccountUser } from '@/auth/generate-account-user';
import { insertGeneratedRow } from '@/seed/insert-generated-row';
import { seedAccount, seedAPIKey, seedPriceList, type ScenarioContext } from '@/seed/scenarios/scenario-builders';
import { seedLiveReadiness } from '@/seed/scenarios/seed-live-readiness';
import { makePlainPDF, pdfBlob } from '@/test-utils/make-documents';
import { startScenario } from '@/test-utils/scenario';
import { useTestApp } from '@/test-utils/setup-app';
import { createTestClient, errorCode, type TestClient } from '@/test-utils/test-client';

const app = useTestApp();

const SIGNER_EMAIL = 'signer@example.net';

type EmailAccount = { readonly accountID: string; readonly testKey: string; readonly ownEmail: string | null };

async function seedEmailAccount(context: ScenarioContext, options: { readonly withUser?: boolean } = {}): Promise<EmailAccount> {
  const account = await seedAccount(context);
  await app.sql(`update accounts set features = '{email_delivery}' where id = $1`, [account.accountID]);
  if (options.withUser === false) return { accountID: account.accountID, testKey: account.testKey.raw, ownEmail: null };
  const user = generateAccountUser({ accountID: account.accountID }, context.rng);
  await insertGeneratedRow(app.sql, accountUsersTable, user);
  return { accountID: account.accountID, testKey: account.testKey.raw, ownEmail: user.email };
}

async function createEmailed(client: TestClient) {
  const form = new FormData();
  form.set('file', pdfBlob(makePlainPDF(1)));
  for (const [key, value] of Object.entries({ delivery: 'email', 'signer[name]': 'Test Signer', 'signer[email]': SIGNER_EMAIL })) form.set(key, value);
  return client.post('/v1/signature_requests', { form });
}

function readAnchors(html: string): string[] {
  return [...html.matchAll(/<a /gu)].map((match) => match[0]);
}

describe('a test delivery: "email" create', () => {
  it('emails only the account\'s own address, marked [TEST], naming the signer address in the body', async () => {
    const context = startScenario(app, 8801);
    await seedPriceList(context);
    const account = await seedEmailAccount(context);
    const response = await createEmailed(createTestClient(app, account.testKey));
    expect(response.status).toBe(201);
    const signerURL = String(response.body['signer_url']);
    expect(app.apiEmail.sent.map((email) => email.to)).toEqual([account.ownEmail]);
    const [email] = app.apiEmail.sent;
    expect(email?.subject.startsWith('[TEST] ')).toBe(true);
    expect(email?.subject).not.toContain(new URL(signerURL).origin);
    expect(email?.text).toContain(SIGNER_EMAIL);
    expect(email?.html).toContain(`<a href="${signerURL}">`);
  });

  it('is refused for an account with no user, which has no address of its own', async () => {
    const context = startScenario(app, 8802);
    await seedPriceList(context);
    const account = await seedEmailAccount(context, { withUser: false });
    const response = await createEmailed(createTestClient(app, account.testKey));
    expect([errorCode(response), app.apiEmail.sent]).toEqual(['feature_unavailable', []]);
  });

  it('refuses with outbound_capacity, charging nothing, past the account\'s share, and other accounts still send', async () => {
    await app.sql('update platform_settings set signer_emails_monthly_account_test = 1 where id = 1');
    const context = startScenario(app, 8803);
    await seedPriceList(context);
    const first = await seedEmailAccount(context);
    const second = await seedEmailAccount(context);
    expect((await createEmailed(createTestClient(app, first.testKey))).status).toBe(201);
    expect(errorCode(await createEmailed(createTestClient(app, first.testKey)))).toBe('outbound_capacity');
    expect((await createEmailed(createTestClient(app, second.testKey))).status).toBe(201);
    expect(app.apiEmail.sent.map((email) => email.to)).toEqual([first.ownEmail, second.ownEmail]);
    expect(await app.sql(`select count(*)::int as requests from requests where account_id = $1`, [first.accountID])).toEqual([{ requests: 1 }]);
    expect(await app.sql(`select count(*)::int as charges from ledger_entries where account_id = $1 and kind = 'charge'`, [first.accountID])).toEqual([{ charges: 1 }]);
  });
});

describe('a live delivery: "email" create', () => {
  it('emails the signer, with the caller\'s name and support contact as escaped plain text and our link the only anchor', async () => {
    await app.sql('update platform_settings set live_mode_enabled = true where id = 1');
    const context = startScenario(app, 8804);
    await seedPriceList(context);
    const account = await seedEmailAccount(context);
    const liveKey = await seedAPIKey(context, { accountID: account.accountID }, 'live');
    await seedLiveReadiness(context, account);
    await app.sql(`update accounts set name = '<b>Fixture</b> & Co', support_contact = 'https://support.example.com/<x>' where id = $1`, [account.accountID]);
    const response = await createEmailed(createTestClient(app, liveKey.raw));
    expect(response.status).toBe(201);
    const [email] = app.apiEmail.sent;
    expect([app.apiEmail.sent.length, email?.to]).toEqual([1, SIGNER_EMAIL]);
    expect(email?.subject.startsWith('[TEST]')).toBe(false);
    expect(email?.html).not.toContain('<b>');
    expect(email?.html).toContain('&lt;b&gt;Fixture&lt;/b&gt; &amp; Co');
    expect(email?.html).toContain('https://support.example.com/&lt;x&gt;');
    expect(readAnchors(email?.html ?? '')).toHaveLength(1);
    expect(email?.html).toContain(`<a href="${String(response.body['signer_url'])}">`);
  });
});
