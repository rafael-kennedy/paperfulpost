// @critical @devtools: the SDK, the CLI and embedSigner against the full
// local stack (pnpm dev; plan 0002, unit 16, Tests). A test request is
// created from a file on disk through the SDK, polled, advanced and its
// webhook (delivered to the local receiver) verified with the SDK; the CLI
// triggers an event, replays it to a local handler under its printed local
// secret, tails the logs and resends; and the SDK's embedSigner frames the
// real signer page in a browser, which posts its loaded message to the
// stored embed origin. Needs the real workerd stack and a browser, so
// vitest (src/devtools) cannot cover it.
import { spawn, spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, test } from '@playwright/test';
import { PDFDocument, StandardFonts } from 'pdf-lib';
import { z } from 'zod';
import { createPaperful } from 'paperful';
import { uploadFromPath } from 'paperful/node';

const API = 'http://localhost:8787';
const RECEIVER = 'http://localhost:8790/received';
const CLI = ['--experimental-strip-types', '--no-warnings', 'packages/paperful/src/cli-main.ts'];
const EMBEDDER = 'http://localhost:5173/e2e/sdk-embed-example.html';

async function writeSamplePDF(path: string): Promise<void> {
  const document = await PDFDocument.create();
  const font = await document.embedFont(StandardFonts.TimesRoman);
  const page = document.addPage([612, 792]);
  page.drawText('Example Holdings Test Co: synthetic agreement', { x: 72, y: 700, size: 18, font });
  page.drawText('Signature: {{sign}}', { x: 72, y: 300, size: 12, font });
  writeFileSync(path, await document.save());
}

const receivedSchema = z.array(z.object({ headers: z.record(z.string(), z.string()), raw: z.string() }));

function runCLI(args: string[], env: Record<string, string>): { status: number | null; stdout: string; stderr: string } {
  return spawnSync(process.execPath, [...CLI, ...args], { encoding: 'utf8', env: { ...process.env, ...env } });
}

test('@critical @devtools the SDK, the CLI and embedSigner work against the local stack', async ({ page }) => {
  test.setTimeout(180_000);
  const { testKey } = z.object({ testKey: z.string() }).parse(JSON.parse(readFileSync('tmp/local-seed.json', 'utf8')));
  const directory = mkdtempSync(join(tmpdir(), 'paperful-e2e-'));
  const pdfPath = join(directory, 'agreement.pdf');
  await writeSamplePDF(pdfPath);
  const pf = createPaperful(testKey, { baseURL: API });

  // SDK: create from a file on disk (streamed), advance, poll, and receive the webhook.
  const endpoint = await pf.webhookEndpoints.create({ url: 'https://hooks.example-receiver.net/devtools' });
  try {
    const created = await pf.signatureRequests.create({ file: uploadFromPath(pdfPath), signer: { name: 'Example Holdings Test Co' }, metadata: { ref: 'devtools-e2e' }, webhook_endpoint: endpoint.id });
    expect(created.status).toBe('awaiting_signer');
    await pf.testHelpers.signatureRequests.advance(created.id, { status: 'completed', outcome: 'signed' });
    await expect.poll(async () => {
      const types: string[] = [];
      for await (const event of pf.events.list({ limit: 100 })) if (event.data.object?.['id'] === created.id) types.push(event.type);
      return types;
    }, { timeout: 60_000 }).toEqual(['signature_request.created', 'signature_request.updated', 'signature_request.completed']);
    const deliveries = async () => receivedSchema.parse(await (await fetch(RECEIVER)).json());
    await expect.poll(async () => (await deliveries()).filter((delivery) => delivery.raw.includes(created.id)).length, { timeout: 90_000 }).toBe(3);
    for (const delivery of (await deliveries()).filter((entry) => entry.raw.includes(created.id))) {
      expect(await pf.webhooks.verify(delivery.raw, delivery.headers, { secret: endpoint.secret ?? '' })).toMatchObject({ object: 'event', data: { object: { id: created.id, metadata: { ref: 'devtools-e2e' } } } });
    }

    // embedSigner: the real signer page in a frame, posting loaded to the stored embed origin.
    const open = await pf.signatureRequests.create({ file: uploadFromPath(pdfPath), signer: { name: 'Example Holdings Test Co' } });
    await page.goto(`${EMBEDDER}#signer=${encodeURIComponent(open.signer_url ?? '')}`);
    await expect(page.locator('#events li').first()).toHaveText('loaded', { timeout: 30_000 });
  } finally {
    await pf.webhookEndpoints.delete(endpoint.id);
  }

  // CLI: login, listen with a local handler, trigger, logs tail, resend.
  const env = { PAPERFUL_API_URL: API, PAPERFUL_CONFIG_DIR: join(directory, 'config') };
  expect(runCLI(['login', '--key', testKey], env).status).toBe(0);
  const forwarded: { headers: Record<string, string | string[] | undefined>; body: string }[] = [];
  const handler = createServer((request, response) => {
    const parts: Uint8Array<ArrayBuffer>[] = [];
    request.on('data', (chunk: Uint8Array) => parts.push(new Uint8Array(chunk)));
    request.on('end', () => {
      void new Blob(parts).text().then((body) => {
        forwarded.push({ headers: request.headers, body });
        response.end('ok');
      });
    });
  });
  await new Promise<void>((resolve) => handler.listen(0, '127.0.0.1', resolve));
  const port = (handler.address() as { port: number }).port;
  const listener = spawn(process.execPath, [...CLI, 'listen', '--forward-to', `http://127.0.0.1:${String(port)}/hooks`], { env: { ...process.env, ...env } });
  let listenerOutput = '';
  listener.stdout.on('data', (chunk: Buffer) => { listenerOutput += chunk.toString('utf8'); });
  try {
    await expect.poll(() => listenerOutput, { timeout: 30_000 }).toContain('Ready.');
    // Events are stamped to the millisecond; listen skips older ones.
    await new Promise((resolve) => setTimeout(resolve, 1500));
    const triggered = runCLI(['trigger', 'signature_request.completed'], env);
    expect(triggered.status, triggered.stderr).toBe(0);
    await expect.poll(() => forwarded.length, { timeout: 60_000 }).toBeGreaterThanOrEqual(3);
    const secret = /secret \(put it in your handler\): (whsec_\S+)/u.exec(listenerOutput)?.[1] ?? '';
    for (const delivery of forwarded) {
      const headers = Object.fromEntries(Object.entries(delivery.headers).flatMap(([name, value]) => (typeof value === 'string' ? [[name, value]] : [])));
      expect(await pf.webhooks.verify(delivery.body, headers, { secret })).toMatchObject({ object: 'event' });
    }
  } finally {
    listener.kill('SIGINT');
    handler.close();
  }
  const logs = runCLI(['logs', 'tail', '--limit', '50'], env);
  expect(logs.stdout).toMatch(/POST +\/v1\/signature_requests 201/u);
  const firstEvent = (await pf.events.list({ limit: 1 }).page()).data[0];
  expect(runCLI(['events', 'resend', firstEvent?.id ?? ''], env).status).toBe(0);
});
