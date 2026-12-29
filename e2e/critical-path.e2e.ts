// @critical: a new developer from sign up to a completed live request,
// against the full local stack (pnpm dev), where email goes to the local
// mailbox and Stripe, Lob and USPS are the local fakes. The link from the
// sign up email creates the account and accepts the legal documents; the
// business profile and a live top-up go live; a live key creates a request
// mailed to a synthetic signer; its page comes back through the staff
// console; and the account's webhook endpoint receives completed. No
// vitest test covers this: it ties the auth pages, the dashboard, the
// API's queues and the staff console together.
import { spawnSync } from 'node:child_process';
import { readFileSync, writeFileSync } from 'node:fs';
import { expect, test, type Page } from '@playwright/test';
import { z } from 'zod';
import { acceptScanAtIntake } from '@/test-utils/accept-scan-at-intake';
import { makeSamplePDF } from '@/test-utils/make-sample-pdf';
import { readDeliveries, signDelivery } from '@/test-utils/read-deliveries';
import { readE2ECopy } from '@/test-utils/read-e2e-copy';

const APP = 'http://localhost:8787';
const MAILBOX = 'http://localhost:8790/mail';
const PASSWORD = 'synthetic horse battery staple';
const DOWNLOAD = readE2ECopy('COPY_SIGNER_DOWNLOAD');
const CONSOLE_CALLS = 'http://localhost:8792/**';

const mailSchema = z.array(z.object({ to: z.string(), template: z.string(), text: z.string() }));

async function readSignUpLink(email: string): Promise<string> {
  const mail = mailSchema.parse(await (await fetch(MAILBOX)).json());
  const sent = mail.findLast((message) => message.to === email && message.template === 'EMAIL_SIGN_UP_LINK');
  return /http:\/\/localhost:8787\/auth\/\S+/u.exec(sent?.text ?? '')?.[0] ?? '';
}

// Sign up by the mailed link: the password, the three documents accepted
// together, and the test key shown once.
async function signUp(page: Page, email: string): Promise<void> {
  await page.goto(`${APP}/auth/sign-up`);
  await page.getByLabel('Email address').fill(email);
  await page.getByRole('button', { name: 'Email me a sign up link' }).click();
  await expect(page.getByText('Check your email')).toBeVisible();
  await expect.poll(async () => readSignUpLink(email)).not.toBe('');
  await page.goto(await readSignUpLink(email));
  await page.getByLabel('Choose a password').fill(PASSWORD);
  await page.getByLabel(/^I accept the Terms of Service/u).check();
  await page.getByRole('button', { name: 'Create account' }).click();
  await expect(page.getByText('pfp_test_')).toBeVisible();
  await page.getByRole('link', { name: 'Continue to your dashboard' }).click();
}

// The business profile and a paid live top-up, the two steps left after
// sign up.
async function goLive(page: Page): Promise<void> {
  await page.goto(`${APP}/settings`);
  await page.getByLabel('Legal business name').fill('Critical Path Test Co');
  await page.getByLabel('Website').fill('https://critical-path.example.com');
  await page.getByLabel('Support contact').fill('mailto:support@example.com');
  await page.getByLabel('What you send, in one line').fill('Synthetic agreements signed on paper.');
  await page.getByRole('button', { name: 'Save' }).click();
  await expect(page.getByText('Saved', { exact: false }).first()).toBeVisible();

  await page.goto(`${APP}/balance?mode=live`);
  await page.getByRole('button', { name: 'Add $25.00' }).click();
  await page.getByRole('button', { name: 'Pay' }).click();
  await expect(page.getByText('Payment received. Your balance is updated.')).toBeVisible();
}

async function createLiveKey(page: Page): Promise<string> {
  await page.goto(`${APP}/keys?mode=live`);
  await page.getByLabel('Name').fill('critical path');
  await page.getByRole('button', { name: 'Create key' }).click();
  const revealed = page.getByTestId('revealed-secret');
  await expect(revealed).toContainText('pfp_live_');
  return revealed.innerText();
}

async function callAPI(key: string, path: string, init: RequestInit = {}): Promise<{ readonly status: number; readonly body: unknown }> {
  const headers = new Headers(init.headers);
  headers.set('authorization', `Bearer ${key}`);
  const response = await fetch(`${APP}${path}`, { ...init, headers });
  return { status: response.status, body: await response.json() };
}

async function createMailedRequest(liveKey: string, endpointID: string): Promise<{ readonly id: string; readonly signerURL: string }> {
  const form = new FormData();
  form.set('file', new Blob([await makeSamplePDF()], { type: 'application/pdf' }), 'agreement.pdf');
  form.set('delivery', 'mail');
  form.set('signer[name]', 'Test Signer');
  form.set('signer[address][line1]', '100 Example St');
  form.set('signer[address][city]', 'Springfield');
  form.set('signer[address][state]', 'IL');
  form.set('signer[address][postal_code]', '62701');
  form.set('metadata[ref]', 'critical-e2e');
  form.set('webhook_endpoint', endpointID);
  const created = await callAPI(liveKey, '/v1/signature_requests', { method: 'POST', body: form });
  expect(created.status, JSON.stringify(created.body)).toBe(201);
  const { id, signer_url: signerURL } = z.object({ id: z.string(), signer_url: z.string() }).parse(created.body);
  return { id, signerURL };
}

// The overview's live numbers, in dollars as shown.
async function readFigures(page: Page): Promise<Record<'available' | 'refundable', string>> {
  await page.goto(`${APP}/?mode=live`);
  const read = async (label: string) => page.locator('dl > div').filter({ has: page.getByText(label, { exact: true }) }).locator('dd').first().innerText();
  return { available: await read('Available'), refundable: await read('Refundable') };
}

const requestSchema = z.object({ status: z.string(), price: z.object({ lines: z.array(z.object({ code: z.string(), state: z.string() })) }) });

// The letter line settles once the mail provider has the letter.
async function readLetterState(liveKey: string, id: string): Promise<string | undefined> {
  const request = requestSchema.parse((await callAPI(liveKey, `/v1/signature_requests/${id}`)).body);
  return request.price.lines.find((line) => line.code === 'outbound_letter')?.state;
}

// The signer's copy of the letter's pages, signed and scanned by the
// simulator behind pnpm simulate:scan.
async function scanSignedPages(page: Page, sent: { readonly id: string; readonly signerURL: string; readonly liveKey: string }): Promise<Buffer> {
  await page.goto(sent.signerURL);
  const downloading = page.waitForEvent('download');
  await page.getByRole('button', { name: DOWNLOAD }).click();
  writeFileSync('tmp/critical-stamped.pdf', readFileSync(await (await downloading).path()));
  const simulated = spawnSync(process.execPath, ['scripts/simulate-scan.ts', 'tmp/critical-stamped.pdf', 'tmp/critical-scan.pdf', sent.id, '9'],
    { encoding: 'utf8', env: { ...process.env, SIMULATE_SCAN_KEY: sent.liveKey } });
  expect(simulated.status, simulated.stderr).toBe(0);
  return readFileSync('tmp/critical-scan.pdf');
}

test('@critical a new developer signs up, goes live and gets a mailed request back completed', async ({ page }) => {
  test.setTimeout(240_000);
  await signUp(page, `critical-${String(Date.now())}@example.com`);
  await goLive(page);
  expect(await readFigures(page)).toEqual({ available: '$25.00', refundable: '$0.00' });
  const liveKey = await createLiveKey(page);
  const endpoint = await callAPI(liveKey, '/v1/webhook_endpoints', {
    method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ url: 'https://hooks.example-receiver.net/critical' }),
  });
  expect(endpoint.status, JSON.stringify(endpoint.body)).toBe(201);
  const { id: endpointID, secret } = z.object({ id: z.string(), secret: z.string() }).parse(endpoint.body);
  try {
    const { id, signerURL } = await createMailedRequest(liveKey, endpointID);
    await expect.poll(async () => readLetterState(liveKey, id), { timeout: 60_000 }).toBe('settled');

    // The charge at create: less to spend, and part of it still refundable.
    const charged = await readFigures(page);
    expect(charged.available).not.toBe('$25.00');
    expect(charged.refundable).not.toBe('$0.00');

    const scan = await scanSignedPages(page, { id, signerURL, liveKey });
    // The console's calls come from an address of their own, so they do not
    // use up the per-connection rate limit the other console tests run
    // under. Set on that origin only: a header on a cross-origin call would
    // turn it into a preflight.
    await page.route(CONSOLE_CALLS, async (route) => route.continue({ headers: { ...route.request().headers(), 'cf-connecting-ip': '198.51.100.40' } }));
    await acceptScanAtIntake(page, { requestID: id, scan });

    await expect.poll(async () => (await readDeliveries(id)).map((delivery) => delivery.event.type), { timeout: 90_000 })
      .toContain('signature_request.completed');
    const completed = (await readDeliveries(id)).filter((delivery) => delivery.event.type === 'signature_request.completed');
    for (const delivery of completed) {
      expect([delivery.event.data.object.status, delivery.event.data.object.metadata]).toEqual(['completed', { ref: 'critical-e2e' }]);
      expect(delivery.headers['webhook-signature']?.split(' ')).toContain(signDelivery(secret, delivery));
    }
    // The dashboard shows the same, in live mode.
    await page.goto(`${APP}/requests/${id}?mode=live`);
    await expect(page.getByText('completed', { exact: false }).first()).toBeVisible();
  } finally {
    await callAPI(liveKey, `/v1/webhook_endpoints/${endpointID}`, { method: 'DELETE' });
  }
});

// vitest cannot cover this: the link crosses the dashboard's page, the auth
// pages, the mailbox and the browser's storage.
test('@critical a new developer opens an agent\'s key link signed out, signs up and approves it', async ({ page }) => {
  const started = await fetch(`${APP}/v1/api_key_approvals`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ name: 'agent project' }) });
  const { key, approval_url: link } = z.object({ key: z.string(), approval_url: z.string() }).parse(await started.json());
  await page.goto(link);
  await expect(page.getByRole('button', { name: 'Sign in' })).toBeVisible();
  await signUp(page, `key-link-${String(Date.now())}@example.com`);
  await expect(page.getByText('agent project')).toBeVisible();
  expect((await callAPI(key, '/v1/balance')).status).toBe(401);
  await page.getByRole('button', { name: 'Approve key' }).click();
  await expect(page.getByText('Approved. The key works now.')).toBeVisible();
  expect((await callAPI(key, '/v1/balance')).status).toBe(200);
});
