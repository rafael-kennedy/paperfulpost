// @smoke: run by pnpm deploy:production against the deployed hosts, with a
// test-mode key of a dedicated smoke account that has traceability
// (PFP_SMOKE_TEST_KEY; docs/runbooks/first-deploy.md, R10). It only ever
// creates synthetic test requests. No vitest test covers this: it is the
// one check of the deployed bindings, secrets, routes and Access.
// Webhook delivery stays with the local tests: production has no smoke
// endpoint and no fetch guard exception.
import { expect, test } from '@playwright/test';
import { z } from 'zod';
import { makePDF, pdfBlob } from '@/test-utils/make-documents';
import { makeSamplePDF } from '@/test-utils/make-sample-pdf';

// Overridable only to try the test against a local stack.
const APP = process.env['PFP_SMOKE_APP_ORIGIN'] ?? 'https://app.paperfulpost.com';
const FILES = process.env['PFP_SMOKE_FILES_ORIGIN'] ?? 'https://files.paperfulpost.com';
const STAFF = process.env['PFP_SMOKE_STAFF_ORIGIN'] ?? 'https://staff.paperfulpost.com';
const API = process.env['PFP_SMOKE_API_ORIGIN'] ?? 'https://api.paperfulpost.com';

// Refuses anything but a test key, so a live one is never spent here. The
// message never holds the value.
function readTestKey(): string {
  const key = process.env['PFP_SMOKE_TEST_KEY'] ?? '';
  if (!key.startsWith('pfp_test_')) throw new TypeError('PFP_SMOKE_TEST_KEY must hold the smoke account\'s test key (pfp_test_...).');
  return key;
}

type Answer = { readonly status: number; readonly body: unknown };

async function callAPI(path: string, init: RequestInit = {}): Promise<Answer> {
  const headers = new Headers(init.headers);
  headers.set('authorization', `Bearer ${readTestKey()}`);
  const response = await fetch(`${APP}${path}`, { ...init, headers });
  return { status: response.status, body: await response.json() };
}

function uploadForm(pdf: Uint8Array): FormData {
  const form = new FormData();
  form.set('file', pdfBlob(pdf), 'smoke.pdf');
  return form;
}

const createdSchema = z.object({ id: z.string(), signer_url: z.string(), pdf_url: z.string() });
const completedSchema = z.object({ status: z.literal('completed'), result: z.object({ receipt: z.string({ error: 'no receipt: the smoke account needs the traceability feature' }) }) });
const eventPageSchema = z.object({
  has_more: z.boolean(),
  data: z.array(z.object({ id: z.string(), type: z.string(), data: z.object({ object: z.looseObject({ id: z.string() }).nullable() }) })),
});

// Walks the event list in order until the request's completed event, waiting
// at the end of the list for one still behind the horizon.
async function findCompletedEvent(requestID: string): Promise<boolean> {
  let cursor = '';
  const deadline = Date.now() + 90_000;
  while (Date.now() < deadline) {
    const answer = await callAPI(`/v1/events?limit=100${cursor}`);
    expect(answer.status).toBe(200);
    const page = eventPageSchema.parse(answer.body);
    if (page.data.some((event) => event.type === 'signature_request.completed' && event.data.object?.id === requestID)) return true;
    const last = page.data.at(-1);
    if (last !== undefined) cursor = `&starting_after=${last.id}`;
    if (!page.has_more) await new Promise((resolve) => { setTimeout(resolve, 2000); });
  }
  return false;
}

const keySetSchema = z.object({ keys: z.array(z.object({ kid: z.string(), x: z.string() })) });
type PublicKey = z.infer<typeof keySetSchema>['keys'][number];

async function readKeySet(path: string): Promise<PublicKey[]> {
  const response = await fetch(`${APP}${path}`);
  expect(response.status, path).toBe(200);
  return keySetSchema.parse(await response.json()).keys;
}

function decodePart(part: string): Uint8Array<ArrayBuffer> {
  return Uint8Array.from(atob(part.replace(/-/gu, '+').replace(/_/gu, '/')), (character) => character.charCodeAt(0));
}

async function verifiesUnder(jws: string, key: PublicKey): Promise<boolean> {
  const [header = '', payload = '', signature = ''] = jws.split('.');
  const publicKey = await crypto.subtle.importKey('jwk', { kty: 'OKP', crv: 'Ed25519', x: key.x }, { name: 'Ed25519' }, false, ['verify']);
  return crypto.subtle.verify({ name: 'Ed25519' }, publicKey, decodePart(signature), new TextEncoder().encode(`${header}.${payload}`));
}

function readPart(jws: string, index: 0 | 1): unknown {
  return JSON.parse(new TextDecoder().decode(decodePart(jws.split('.')[index] ?? '')));
}

// The verification guide's key steps (docs-site/guides/verify-receipt.md).
async function expectTestReceipt(receipt: string, requestID: string): Promise<void> {
  const testKeys = await readKeySet('/.well-known/paperfulpost-test-keys.json');
  const liveKeys = await readKeySet('/.well-known/paperfulpost-keys.json');
  const { kid } = z.object({ alg: z.literal('EdDSA'), kid: z.string() }).parse(readPart(receipt, 0));
  const key = testKeys.find((one) => one.kid === kid);
  if (key === undefined) throw new TypeError(`the receipt's key ${kid} is not in the published test key set`);
  expect(await verifiesUnder(receipt, key)).toBe(true);
  expect(readPart(receipt, 1)).toMatchObject({ object: 'receipt', request: requestID, livemode: false });
  expect(liveKeys.map((one) => one.kid)).not.toContain(kid);
  for (const live of liveKeys) expect(await verifiesUnder(receipt, live), live.kid).toBe(false);
}

test('@smoke a test request is created, signed for, advanced to completed, listed as an event and receipted', async ({ page }) => {
  test.setTimeout(180_000);
  const form = uploadForm(await makeSamplePDF());
  form.set('signer[name]', 'Smoke Test Signer');
  const created = await callAPI('/v1/signature_requests', { method: 'POST', body: form });
  expect(created.status, JSON.stringify(created.body)).toBe(201);
  const request = createdSchema.parse(created.body);

  // By role, not copy, which changes: the page's one button is the download.
  expect((await page.goto(request.signer_url))?.status()).toBe(200);
  await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
  await expect(page.getByRole('button')).toBeVisible();
  const pdf = await fetch(request.pdf_url);
  expect(pdf.status).toBe(200);
  expect(new TextDecoder().decode((await pdf.arrayBuffer()).slice(0, 5))).toBe('%PDF-');

  const advanced = await callAPI(`/v1/test_helpers/signature_requests/${request.id}/advance`, {
    method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ status: 'completed' }),
  });
  expect(advanced.status, JSON.stringify(advanced.body)).toBe(200);
  const { result } = completedSchema.parse(advanced.body);
  expect(await findCompletedEvent(request.id), 'no completed event in GET /v1/events').toBe(true);
  await expectTestReceipt(result.receipt, request.id);
});

// A page of 300,000 separate text runs, over what the pdf Worker will do:
// whether its own caps or the platform's CPU limit stops it, the caller
// must get pdf_unprocessable and not a server error.
test('@smoke a PDF too expensive to process is refused as pdf_unprocessable', async () => {
  test.setTimeout(120_000);
  const runs = Array.from({ length: 300_000 }, (_, index) => ({ text: 'ab', x: 72 + (index % 400), y: 72 + (index % 600) }));
  const refused = await callAPI('/v1/files', { method: 'POST', body: uploadForm(makePDF([{ texts: runs }], { compress: true })) });
  expect([refused.status, z.object({ error: z.object({ code: z.string() }) }).parse(refused.body).error.code]).toEqual([400, 'pdf_unprocessable']);
});

function expectSecurityHeaders(response: Response): void {
  const header = (name: string): string => response.headers.get(name) ?? '';
  expect(header('content-security-policy'), response.url).toContain("default-src 'self'");
  expect(header('content-security-policy'), response.url).toContain("frame-ancestors 'none'");
  expect(header('strict-transport-security'), response.url).toContain('max-age=');
  expect(header('x-content-type-options'), response.url).toBe('nosniff');
  expect(header('x-frame-options'), response.url).toBe('DENY');
}

test('@smoke the app, API and files hosts send the security headers, and the docs are served', async () => {
  const docs = await fetch(`${APP}/docs/quickstart`);
  expect(docs.status).toBe(200);
  expectSecurityHeaders(docs);
  expectSecurityHeaders(await fetch(`${APP}/v1/events`));
  expectSecurityHeaders(await fetch(`${API}/v1/events`));
  // The API host answers no session route.
  const dashboard = await fetch(`${API}/dashboard/api/test/api_keys`);
  expect([dashboard.status, dashboard.headers.get('set-cookie')]).toEqual([404, null]);
  expectSecurityHeaders(await fetch(`${FILES}/production-smoke-missing`));
});

// Access answers for the whole staff host before the Worker runs, with its
// own headers, so the redirect is what there is to check.
test('@smoke the staff host sends an unauthenticated visitor to Cloudflare Access', async () => {
  for (const path of ['/', '/staff-api/me']) {
    const response = await fetch(`${STAFF}${path}`, { redirect: 'manual' });
    expect(response.status, path).toBe(302);
    expect(new URL(response.headers.get('location') ?? STAFF).hostname, path).toMatch(/\.cloudflareaccess\.com$/u);
  }
});
