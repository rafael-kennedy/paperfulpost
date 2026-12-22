// @critical @loop: the prototype loop end to end against the full local
// stack (pnpm dev). A live link request (nothing is mailed; the intake
// takes only live pages) with metadata and its own webhook endpoint is
// created through the API; its stamped PDF is downloaded from the signer
// page; the scan simulator prints, signs and scans it; on the staff Worker's
// intake page, signed in as the seeded staff member, a pickup is logged,
// the envelope opened with the scan, every page matched by its QR code and
// the scan finished (split); the intake is claimed for its check, every
// page's content and every field ticked, and accepted. The local receiver then holds updated (received) and
// completed, signed with the endpoint's secret and carrying the metadata;
// the request is completed and signed with its derived scan as the result
// file; and the old signer link is gone. Each run makes its own request
// and endpoint and deletes the endpoint after.
import { createHmac } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { readFileSync, writeFileSync } from 'node:fs';
import { expect, test } from '@playwright/test';
import { PDFDocument, StandardFonts } from 'pdf-lib';
import { z } from 'zod';

const API = 'http://localhost:8787';
const CONSOLE = 'http://localhost:8792/';
const RECEIVER = 'http://localhost:8790/received';
const DOWNLOAD = '[Placeholder: download button]';
const BOX = '[Placeholder: mailbox]';
const LOG_PICKUP = '[Placeholder: log the pickup]';
const ENVELOPE = '[Placeholder: choose the envelope image (PDF, JPEG or PNG)]';
const UPLOAD = '[Placeholder: choose the scan files (PDF, JPEG or PNG)]';
const NEW_ENVELOPE = '[Placeholder: new envelope]';
const OPEN_ENVELOPE = '[Placeholder: open and match]';
const FINISH_SCAN = '[Placeholder: finish the scan]';
const CLAIM = '[Placeholder: claim for the next step]';
const ACCEPT = '[Placeholder: Accept and complete]';
const CONTENT_MATCHES = '[Placeholder: content matches]';
const FIELD_SIGNED = '[Placeholder: signed]';
const SUBMIT = '[Placeholder: submit this step]';
const UNAVAILABLE = '[Placeholder: this link is not available]';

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

test('@critical @loop a request goes from create to completed through the signer page, a simulated scan and the staff intake', async ({ page }) => {
  test.setTimeout(180_000);
  const { liveKey } = z.object({ liveKey: z.string() }).parse(JSON.parse(readFileSync('tmp/local-seed.json', 'utf8')));
  const endpoint = await callAPI(liveKey, '/v1/webhook_endpoints', {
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
    const created = await callAPI(liveKey, '/v1/signature_requests', { method: 'POST', body: form });
    expect(created.status, JSON.stringify(created.body)).toBe(201);
    const { id, signer_url: signerURL } = z.object({ id: z.string(), signer_url: z.string() }).parse(created.body);

    // The signer downloads the stamped PDF from the signer page (a live
    // embed origin must be https, so the local embedder frames only test
    // requests; e2e/signer-page.e2e.ts covers embedding); the simulator
    // signs and scans it.
    await page.goto(signerURL);
    const downloading = page.waitForEvent('download');
    await page.getByRole('button', { name: DOWNLOAD }).click();
    writeFileSync('tmp/loop-stamped.pdf', readFileSync(await (await downloading).path()));
    // The script behind pnpm simulate:scan; it reads the request's fields
    // from the API.
    const simulated = spawnSync(process.execPath, ['scripts/simulate-scan.ts', 'tmp/loop-stamped.pdf', 'tmp/loop-scan.pdf', id, '5'], { encoding: 'utf8' });
    expect(simulated.status, simulated.stderr).toBe(0);
    const scan = readFileSync('tmp/loop-scan.pdf');

    // The staff intake: pickup, open the envelope with the scan, match
    // every page, finish the scan (split), then claim and accept.
    await page.goto(`${CONSOLE}#/pickup`);
    await page.getByLabel(BOX).fill('PO Box 100');
    await page.getByRole('button', { name: LOG_PICKUP }).click();
    writeFileSync('tmp/loop-envelope.pdf', await makeSamplePDF());
    await page.getByRole('link', { name: NEW_ENVELOPE }).last().click();
    await page.getByLabel(ENVELOPE).setInputFiles('tmp/loop-envelope.pdf');
    await page.getByLabel(UPLOAD).setInputFiles({ name: 'scan.pdf', mimeType: 'application/pdf', buffer: scan });
    await page.getByRole('button', { name: OPEN_ENVELOPE }).click();
    await expect(page.getByText(`request ${id}, 0 pages not matched`)).toBeVisible({ timeout: 60_000 });
    await page.getByRole('button', { name: FINISH_SCAN }).click();
    await page.getByRole('button', { name: CLAIM }).click();
    // The verifier ticks each page's content and each field; each tick
    // takes its buttons away.
    for (const name of [CONTENT_MATCHES, FIELD_SIGNED]) {
      const buttons = page.getByRole('button', { name, exact: true });
      await expect(buttons.first()).toBeVisible();
      for (let left = await buttons.count(); left > 0; left -= 1) {
        await buttons.first().click();
        await expect(buttons).toHaveCount(left - 1);
      }
    }
    await page.getByRole('button', { name: ACCEPT }).click();
    await expect(page.getByRole('button', { name: ACCEPT })).toHaveCount(0);
    await page.getByRole('button', { name: SUBMIT }).click();
    await expect(page.getByRole('status')).toBeVisible();

    // updated (received), then completed, as advance fires them.
    await expect.poll(async () => (await readDeliveries(id)).map((delivery) => delivery.event.type), { timeout: 90_000 })
      .toEqual(['signature_request.created', 'signature_request.updated', 'signature_request.completed']);
    const deliveries = await readDeliveries(id);
    expect(deliveries.map((delivery) => [delivery.event.data.object.status, delivery.event.data.object.metadata])).toEqual([
      ['awaiting_signer', { ref: 'loop-e2e' }], ['processing', { ref: 'loop-e2e' }], ['completed', { ref: 'loop-e2e' }],
    ]);
    for (const delivery of deliveries) expect(delivery.headers['webhook-signature']?.split(' ')).toContain(sign(secret, delivery));

    const request = z.object({ status: z.string(), result: z.object({ outcome: z.string(), scan: z.string() }) })
      .parse((await callAPI(liveKey, `/v1/signature_requests/${id}`)).body);
    expect([request.status, request.result.outcome]).toEqual(['completed', 'signed']);
    expect((await callAPI(liveKey, `/v1/files/${request.result.scan}`)).body).toMatchObject({ id: request.result.scan, purpose: 'scan' });
    // The old signer link is revoked: its token is refused with 404 and
    // the page says the link is not available.
    const session = page.waitForResponse((response) => response.url().endsWith('/signer/session'));
    await page.goto(signerURL);
    expect((await session).status()).toBe(404);
    await expect(page.getByText(UNAVAILABLE)).toBeVisible();
  } finally {
    await callAPI(liveKey, `/v1/webhook_endpoints/${endpointID}`, { method: 'DELETE' });
  }
});
