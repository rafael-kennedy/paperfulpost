// @critical @loop: the prototype loop end to end against the full local
// stack (pnpm dev; plan 0002, unit 5p, Tests, Prototype loop). A test
// request with metadata and its own webhook endpoint is created through
// the API; its stamped PDF is downloaded from the signer page, embedded
// in the stand-in embedder as an account's site frames it; the scan
// simulator prints, signs and scans it; the dev intake page uploads the
// scan, matches every page by its QR code and accepts it. The local
// receiver then holds updated (received) and completed, signed with the
// endpoint's secret and carrying the metadata; the request is completed
// and signed with a result file; and the old signer link is gone. Each
// run makes its own request and endpoint and deletes the endpoint after.
import { createHmac } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { readFileSync, writeFileSync } from 'node:fs';
import { expect, test } from '@playwright/test';
import { PDFDocument, StandardFonts } from 'pdf-lib';
import { z } from 'zod';
import { readE2ECopy } from '@/test-utils/read-e2e-copy';

const API = 'http://localhost:8787';
const INTAKE = 'http://localhost:8788/dev/intake';
// The stand-in embedder (Vite, a stored test-mode embed origin in the seed).
const EMBEDDER = 'http://localhost:5173/e2e/embed-example.html';
const RECEIVER = 'http://localhost:8790/received';
const DOWNLOAD = readE2ECopy('COPY_SIGNER_DOWNLOAD');
const UPLOAD = readE2ECopy('COPY_INTAKE_UPLOAD');
const ACCEPT = readE2ECopy('COPY_INTAKE_ACCEPT');
const RESULT = readE2ECopy('COPY_INTAKE_RESULT');
const UNAVAILABLE = readE2ECopy('COPY_SIGNER_UNAVAILABLE');

// One synthetic page with a {{sign}} tag.
async function makeSamplePDF(): Promise<Uint8Array<ArrayBuffer>> {
  const document = await PDFDocument.create();
  const font = await document.embedFont(StandardFonts.TimesRoman);
  const page = document.addPage([612, 792]);
  page.drawText('Example Holdings Test Co: synthetic agreement', { x: 72, y: 700, size: 18, font });
  for (let line = 0; line < 12; line += 1) page.drawText(`Clause ${String(line + 1)}: the parties agree to these synthetic terms.`, { x: 72, y: 660 - line * 18, size: 11, font });
  page.drawText('Signature: {{sign}}', { x: 72, y: 300, size: 12, font });
  return new Uint8Array(await document.save());
}

type Call = { readonly status: number; readonly body: Record<string, unknown> };

async function callAPI(key: string, path: string, init: RequestInit = {}): Promise<Call> {
  const headers = new Headers(init.headers);
  headers.set('authorization', `Bearer ${key}`);
  const response = await fetch(`${API}${path}`, { ...init, headers });
  return { status: response.status, body: z.record(z.string(), z.unknown()).parse(await response.json()) };
}

const receivedSchema = z.array(z.object({ headers: z.record(z.string(), z.string()), raw: z.string(), body: z.unknown() }));
const eventSchema = z.object({ type: z.string(), data: z.object({ object: z.object({ id: z.string(), status: z.string(), metadata: z.record(z.string(), z.string()) }) }) });

// The Standard Webhooks signature, as any library checks it.
function sign(secret: string, delivery: { readonly headers: Record<string, string>; readonly raw: string }): string {
  const key = Uint8Array.from(atob(secret.slice('whsec_'.length)), (character) => character.charCodeAt(0));
  const content = `${delivery.headers['webhook-id'] ?? ''}.${delivery.headers['webhook-timestamp'] ?? ''}.${delivery.raw}`;
  return `v1,${createHmac('sha256', key).update(content).digest('base64')}`;
}

async function readDeliveries(requestID: string) {
  const all = receivedSchema.parse(await (await fetch(RECEIVER)).json());
  return all.flatMap((delivery) => {
    const parsed = eventSchema.safeParse(delivery.body);
    return parsed.success && parsed.data.data.object.id === requestID ? [{ ...delivery, event: parsed.data }] : [];
  });
}

test('@critical @loop a request goes from create to completed through the signer page, a simulated scan and the dev intake', async ({ page }) => {
  test.setTimeout(180_000);
  const { testKey } = z.object({ testKey: z.string() }).parse(JSON.parse(readFileSync('tmp/local-seed.json', 'utf8')));
  const endpoint = await callAPI(testKey, '/v1/webhook_endpoints', {
    method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ url: 'https://hooks.example-receiver.net/loop' }),
  });
  expect(endpoint.status, JSON.stringify(endpoint.body)).toBe(201);
  const { id: endpointID, secret } = z.object({ id: z.string(), secret: z.string() }).parse(endpoint.body);
  try {
    const form = new FormData();
    form.set('file', new Blob([await makeSamplePDF()], { type: 'application/pdf' }), 'agreement.pdf');
    form.set('signer[name]', 'Test Signer');
    form.set('metadata[ref]', 'loop-e2e');
    form.set('webhook_endpoint', endpointID);
    const created = await callAPI(testKey, '/v1/signature_requests', { method: 'POST', body: form });
    expect(created.status, JSON.stringify(created.body)).toBe(201);
    const { id, signer_url: signerURL } = z.object({ id: z.string(), signer_url: z.string() }).parse(created.body);

    // The signer downloads the stamped PDF from the embedded signer page;
    // the simulator signs and scans it.
    await page.goto(`${EMBEDDER}#signer=${encodeURIComponent(signerURL)}`);
    const downloading = page.waitForEvent('download');
    await page.frameLocator('#signer').getByRole('button', { name: DOWNLOAD }).click();
    writeFileSync('tmp/loop-stamped.pdf', readFileSync(await (await downloading).path()));
    // The script behind pnpm simulate:scan; it reads the request's fields
    // from the API.
    const simulated = spawnSync(process.execPath, ['--experimental-strip-types', '--no-warnings', 'scripts/simulate-scan.ts', 'tmp/loop-stamped.pdf', 'tmp/loop-scan.pdf', id, '5'], { encoding: 'utf8' });
    expect(simulated.status, simulated.stderr).toBe(0);
    const scan = readFileSync('tmp/loop-scan.pdf');

    // The dev intake matches every page and accepts the scan.
    await page.goto(INTAKE);
    await page.getByLabel(UPLOAD).setInputFiles({ name: 'scan.pdf', mimeType: 'application/pdf', buffer: scan });
    await expect(page.getByText(readE2ECopy('COPY_INTAKE_REQUEST', { request: id, missing: 0 }))).toBeVisible({ timeout: 60_000 });
    await page.getByRole('button', { name: ACCEPT }).click();
    await expect(page.getByRole('link', { name: RESULT })).toBeVisible();

    // updated (received), then completed, as advance fires them (R4-5).
    await expect.poll(async () => (await readDeliveries(id)).map((delivery) => delivery.event.type), { timeout: 90_000 })
      .toEqual(['signature_request.created', 'signature_request.updated', 'signature_request.completed']);
    const deliveries = await readDeliveries(id);
    expect(deliveries.map((delivery) => [delivery.event.data.object.status, delivery.event.data.object.metadata])).toEqual([
      ['awaiting_signer', { ref: 'loop-e2e' }], ['processing', { ref: 'loop-e2e' }], ['completed', { ref: 'loop-e2e' }],
    ]);
    for (const delivery of deliveries) expect(delivery.headers['webhook-signature']?.split(' ')).toContain(sign(secret, delivery));

    const request = z.object({ status: z.string(), result: z.object({ outcome: z.string(), scan: z.string() }) })
      .parse((await callAPI(testKey, `/v1/signature_requests/${id}`)).body);
    expect([request.status, request.result.outcome]).toEqual(['completed', 'signed']);
    expect((await callAPI(testKey, `/v1/files/${request.result.scan}`)).body).toMatchObject({ id: request.result.scan, purpose: 'scan' });
    const result = await page.request.get(new URL(String(await page.getByRole('link', { name: RESULT }).getAttribute('href')), page.url()).href);
    expect([result.status(), (await result.body()).subarray(0, 5).toString('latin1')]).toEqual([200, '%PDF-']);
    // The old signer link is revoked: its token is refused with 404 and
    // the page says the link is not available.
    const session = page.waitForResponse((response) => response.url().endsWith('/signer/session'));
    await page.goto(signerURL);
    expect((await session).status()).toBe(404);
    await expect(page.getByText(UNAVAILABLE)).toBeVisible();
  } finally {
    await callAPI(testKey, `/v1/webhook_endpoints/${endpointID}`, { method: 'DELETE' });
  }
});
