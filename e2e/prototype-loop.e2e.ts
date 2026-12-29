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
import { spawnSync } from 'node:child_process';
import { readFileSync, writeFileSync } from 'node:fs';
import { expect, test } from '@playwright/test';
import { z } from 'zod';
import { acceptScanAtIntake } from '@/test-utils/accept-scan-at-intake';
import { makeSamplePDF } from '@/test-utils/make-sample-pdf';
import { readDeliveries, signDelivery } from '@/test-utils/read-deliveries';

const API = 'http://localhost:8787';
const DOWNLOAD = '[Placeholder: download button]';
const UNAVAILABLE = '[Placeholder: this link is not available]';

type Call = { readonly status: number; readonly body: Record<string, unknown> };

async function callAPI(key: string, path: string, init: RequestInit = {}): Promise<Call> {
  const headers = new Headers(init.headers);
  headers.set('authorization', `Bearer ${key}`);
  const response = await fetch(`${API}${path}`, { ...init, headers });
  return { status: response.status, body: z.record(z.string(), z.unknown()).parse(await response.json()) };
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

    // The staff intake: pickup, match, check and accept.
    await acceptScanAtIntake(page, { requestID: id, scan });

    // updated (received), then completed, as advance fires them.
    await expect.poll(async () => (await readDeliveries(id)).map((delivery) => delivery.event.type), { timeout: 90_000 })
      .toEqual(['signature_request.created', 'signature_request.updated', 'signature_request.completed']);
    const deliveries = await readDeliveries(id);
    expect(deliveries.map((delivery) => [delivery.event.data.object.status, delivery.event.data.object.metadata])).toEqual([
      ['awaiting_signer', { ref: 'loop-e2e' }], ['processing', { ref: 'loop-e2e' }], ['completed', { ref: 'loop-e2e' }],
    ]);
    for (const delivery of deliveries) expect(delivery.headers['webhook-signature']?.split(' ')).toContain(signDelivery(secret, delivery));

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
