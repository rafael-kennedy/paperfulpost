// The TypeScript SDK, the CLI,
// the MCP server and the Rust SDK run against the real
// API app (real database, vault, pdf
// and webhooks consumers; src/test-utils/setup-app.ts). A test request is
// created from a PDF on disk (streamed), polled, advanced, and its webhook
// is received and verified with the SDK. Breaks when an API change leaves
// the SDK, the CLI or the MCP tools behind, or when the API signs
// differently from the way the SDK verifies.
import { spawn } from 'node:child_process';
import { mkdtemp, stat, writeFile } from 'node:fs/promises';
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { Readable } from 'node:stream';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import { createMCPServer } from '@mcp/create-mcp-server';
import { openKeySession, type KeySession } from '@mcp/key-session';
import { signStandardWebhook } from '@/crypto/crypto-contract';
import { seedAccount, seedPriceList, type SeededAccount } from '@/seed/scenarios/scenario-builders';
import { callDashboard, seedSignedInAccount } from '@/test-utils/dashboard-client';
import { makePlainPDF } from '@/test-utils/make-documents';
import { startScenario } from '@/test-utils/scenario';
import { useTestApp } from '@/test-utils/setup-app';
import { createPaperful, type Paperful } from 'paperfulpost';
import { PaperfulError } from 'paperfulpost/errors';
import { uploadFromPath } from 'paperfulpost/node';
import { signWebhook, verifyWebhook } from 'paperfulpost/webhooks';
import type { CLIEnvironment } from '@sdk/cli-environment';
import { runCLI } from '@sdk/run-cli';

const app = useTestApp();
const API = 'https://api.paperfulpost.test';
const RECEIVER_URL = 'https://hooks.caller-fixture.net/sdk';

const inProcessFetch: typeof fetch = async (input, init) => app.api.request(new Request(input, init));

async function arrange(seed: number): Promise<{ account: SeededAccount; pf: Paperful; pdfPath: string }> {
  const context = startScenario(app, seed);
  await seedPriceList(context);
  const account = await seedAccount(context);
  const directory = await mkdtemp(join(tmpdir(), 'paperful-sdk-'));
  const pdfPath = join(directory, 'agreement.pdf');
  await writeFile(pdfPath, makePlainPDF(2));
  return { account, pf: createPaperful(account.testKey.raw, { baseURL: API, fetch: inProcessFetch, maxRetries: 0 }), pdfPath };
}

type Delivery = { readonly headers: Headers; readonly text: string };

// A receiver behind the endpoint's URL, as the caller's own server would be.
function receiveAt(url: string): Delivery[] {
  const deliveries: Delivery[] = [];
  app.fetcher.handlers.set(url, async (request) => {
    deliveries.push({ headers: request.headers, text: await request.text() });
    return new Response('ok');
  });
  return deliveries;
}

describe('TypeScript SDK against the API', () => {
  it('creates a request from a file on disk, polls it, and receives and verifies the webhook', async () => {
    const { pf, pdfPath } = await arrange(1601);
    const deliveries = receiveAt(RECEIVER_URL);
    const endpoint = await pf.webhookEndpoints.create({ url: RECEIVER_URL, enabled_events: ['*'] });
    expect(endpoint.secret).toMatch(/^whsec_/u);

    const created = await pf.signatureRequests.create({ file: uploadFromPath(pdfPath), signer: { name: 'Example Holdings Test Co' }, metadata: { ref: 'sdk-e2e' }, webhook_endpoint: endpoint.id });
    expect([created.status, created.metadata, created.price.currency]).toEqual(['awaiting_signer', { ref: 'sdk-e2e' }, 'usd']);
    expect(await pf.signatureRequests.retrieve(created.id)).toMatchObject({ id: created.id, status: 'awaiting_signer' });

    const advanced = await pf.testHelpers.signatureRequests.advance(created.id, { status: 'completed', outcome: 'signed' });
    expect([advanced.status, advanced.result?.outcome]).toEqual(['completed', 'signed']);

    // Polling: the event log, oldest first, one page at a time.
    const polled: string[] = [];
    for await (const event of pf.events.list({ limit: 1 })) polled.push(event.type);
    expect(polled).toEqual(['signature_request.created', 'signature_request.updated', 'signature_request.completed']);

    // The webhook: signed by the API, verified by the SDK, same event as polled.
    await app.webhooks.drain();
    const completed = deliveries.at(-1);
    expect(deliveries).toHaveLength(3);
    const nowSeconds = Math.floor(app.clock.now().getTime() / 1000);
    const event = await pf.webhooks.verify(completed?.text ?? '', completed?.headers ?? new Headers(), { secret: endpoint.secret ?? '', nowSeconds });
    expect(event).toMatchObject({ type: 'signature_request.completed', data: { object: { id: created.id, status: 'completed', metadata: { ref: 'sdk-e2e' } } } });
    // Both directions agree: what the API signs, the SDK signs, and the reverse.
    const message = { id: completed?.headers.get('webhook-id') ?? '', timestamp: Number(completed?.headers.get('webhook-timestamp')), body: completed?.text ?? '' };
    expect(await signWebhook(endpoint.secret ?? '', message)).toBe(await signStandardWebhook(endpoint.secret ?? '', { ...message, body: new TextEncoder().encode(message.body) }));
    // One changed byte is refused.
    await expect(verifyWebhook(`${completed?.text ?? ''} `, completed?.headers ?? new Headers(), { secret: endpoint.secret ?? '', nowSeconds })).rejects.toMatchObject({ reason: 'no_matching_signature' });
  });

  it('auto-paginates, maps errors, and takes a quote by page count', async () => {
    const { pf, pdfPath } = await arrange(1602);
    for (let index = 0; index < 3; index += 1) await pf.signatureRequests.create({ file: uploadFromPath(pdfPath), signer: { name: 'Example Signer' }, metadata: { n: String(index) } });
    const seen: string[] = [];
    for await (const request of pf.signatureRequests.list({ limit: 1 })) seen.push(request.id);
    expect(new Set(seen).size).toBe(3);
    expect((await pf.signatureRequests.list({ limit: 2, metadata: { n: '1' } }).page()).data).toHaveLength(1);

    const failure = await pf.signatureRequests.retrieve('sr_doesnotexist').catch((error: unknown) => error);
    expect(failure).toBeInstanceOf(PaperfulError);
    expect(failure).toMatchObject({ status: 404, code: 'resource_missing', type: 'invalid_request_error' });
    expect((await pf.quotes.create({ page_count: 2, signer: { name: 'Example Signer' } })).page_count).toBe(2);
    expect((await pf.balance.retrieve()).object).toBe('balance');
  });
});

type CLIRun = { readonly code: number; readonly out: string[]; readonly err: string[] };

function cliEnvironment(overrides: Partial<CLIEnvironment>, configDirectory: string, sink: { out: string[]; err: string[] }): CLIEnvironment {
  return {
    env: {}, configDirectory, fetch: inProcessFetch, forwardFetch: async () => new Response('ok'),
    sleep: async () => undefined, nowMilliseconds: () => app.clock.now().getTime(),
    out: (line) => { sink.out.push(line); }, err: (line) => { sink.err.push(line); },
    readSecretLine: async () => null, signal: new AbortController().signal, ...overrides,
  };
}

async function runWith(argv: string[], configDirectory: string, overrides: Partial<CLIEnvironment> = {}): Promise<CLIRun> {
  const sink = { out: [] as string[], err: [] as string[] };
  const code = await runCLI(argv, cliEnvironment(overrides, configDirectory, sink));
  return { code, ...sink };
}

describe('CLI against the API', () => {
  it('login stores the key with mode 0600, trigger fires an event, listen replays it signed with the local secret, logs tail and events resend work', async () => {
    const { account, pf } = await arrange(1603);
    const configDirectory = await mkdtemp(join(tmpdir(), 'paperful-cli-'));

    // login: a live key and a key the API refuses are not stored.
    expect((await runWith(['login', '--key', 'pfp_live_exampleexample'], configDirectory)).code).toBe(2);
    expect((await runWith(['login', '--key', 'pfp_test_notarealkeyatall'], configDirectory)).code).toBe(1);
    expect((await runWith(['logs', 'tail'], configDirectory)).code).toBe(2);
    const login = await runWith(['login', '--key', account.testKey.raw], configDirectory);
    expect(login.code, login.err.join('\n')).toBe(0);
    expect((await stat(join(configDirectory, 'config.json'))).mode & 0o777).toBe(0o600);

    // listen: events made after it starts are forwarded, signed with the
    // printed secret; the one made before it starts is not.
    const before = await runWith(['trigger', 'signature_request.created'], configDirectory);
    expect(before.code, before.err.join('\n')).toBe(0);
    app.clock.advance(5000);
    const forwarded: { url: string; headers: Headers; body: string }[] = [];
    const abort = new AbortController();
    let sleeps = 0;
    const listening = runWith(['listen', '--forward-to', 'http://localhost:4321/hooks'], configDirectory, {
      signal: abort.signal,
      forwardFetch: async (input, init) => {
        forwarded.push({ url: input instanceof Request ? input.url : String(input), headers: new Headers(init?.headers), body: typeof init?.body === 'string' ? init.body : '' });
        return new Response('ok');
      },
      sleep: async () => {
        sleeps += 1;
        if (sleeps === 1) {
          app.clock.advance(1000);
          const triggered = await runWith(['trigger', 'signature_request.completed'], configDirectory);
          expect(triggered.code, triggered.err.join('\n')).toBe(0);
        } else abort.abort();
      },
    });
    const run = await listening;
    expect(run.code).toBe(0);
    const secret = /secret \(put it in your handler\): (whsec_\S+)/u.exec(run.out.join('\n'))?.[1] ?? '';
    expect(secret).toMatch(/^whsec_local/u);
    expect(forwarded.map((call) => [call.url, (JSON.parse(call.body) as { type: string }).type])).toEqual([
      ['http://localhost:4321/hooks', 'signature_request.created'], ['http://localhost:4321/hooks', 'signature_request.updated'], ['http://localhost:4321/hooks', 'signature_request.completed'],
    ]);
    const nowSeconds = Math.floor(app.clock.now().getTime() / 1000);
    for (const call of forwarded) {
      expect(await verifyWebhook(call.body, call.headers, { secret, nowSeconds })).toMatchObject({ object: 'event', livemode: false });
    }
    expect(run.out.join('\n')).toContain('answered 200');
    // Events from before listen started were not replayed.
    expect(forwarded).toHaveLength(3);

    const logs = await runWith(['logs', 'tail', '--limit', '50'], configDirectory);
    expect(logs.out.some((line) => line.includes('POST   /v1/signature_requests 201'))).toBe(true);

    // events resend: sent again to the endpoint that wants it.
    await app.webhooks.drain();
    const deliveries = receiveAt(RECEIVER_URL);
    await pf.webhookEndpoints.create({ url: RECEIVER_URL });
    const firstEvent = (await pf.events.list({ limit: 1 }).page()).data[0];
    const resent = await runWith(['events', 'resend', firstEvent?.id ?? ''], configDirectory);
    expect(resent.code, resent.err.join('\n')).toBe(0);
    await app.webhooks.drain();
    expect(deliveries.map((delivery) => delivery.headers.get('webhook-id'))).toEqual([firstEvent?.id]);
    expect((await runWith(['events', 'resend', 'sr_notanevent'], configDirectory)).code).toBe(2);
    expect((await runWith(['trigger', 'balance.low'], configDirectory)).code).toBe(2);
  });
});

// The MCP server's key handling, as the binary opens it; waiting takes no
// real time.
async function openTestKeys(env: Record<string, string>): Promise<KeySession> {
  let now = app.clock.now().getTime();
  return openKeySession({
    env: { PAPERFUL_API_URL: API, PAPERFUL_CONFIG_DIR: await mkdtemp(join(tmpdir(), 'paperful-mcp-config-')), ...env },
    fetch: inProcessFetch, now: () => now,
    sleep: async (milliseconds) => {
      now += milliseconds;
    },
  });
}

async function connectAgent(keys: KeySession, filesDirectory?: string): Promise<Client> {
  const [clientSide, serverSide] = InMemoryTransport.createLinkedPair();
  await createMCPServer(keys, { filesDirectory }).connect(serverSide);
  const client = new Client({ name: 'test-agent', version: '0.0.0' });
  await client.connect(clientSide);
  return client;
}

function text(result: unknown): string {
  return String((result as { content: { text: string }[] }).content[0]?.text);
}

describe('MCP server against the API', () => {
  it('lists its tools, and creates, quotes and retrieves through them', async () => {
    const { account, pdfPath } = await arrange(1604);
    const client = await connectAgent(await openTestKeys({ PAPERFUL_KEY: account.testKey.raw }), dirname(pdfPath));
    expect((await client.listTools()).tools.map((tool) => tool.name).sort()).toEqual(['create_api_key', 'create_quote', 'create_signature_request', 'get_api_key', 'get_signature_request']);

    const quote = await client.callTool({ name: 'create_quote', arguments: { page_count: 2, signer: { name: 'Example Signer' } } });
    expect(JSON.parse(text(quote)), text(quote)).toMatchObject({ object: 'quote', page_count: 2 });

    const createdResult = await client.callTool({ name: 'create_signature_request', arguments: { file_path: pdfPath, signer: { name: 'Example Signer' }, metadata: { ref: 'mcp' } } });
    const created = JSON.parse(text(createdResult)) as { id: string; signer_url: string };
    expect(created.signer_url).toMatch(/\/signer\//u);
    expect(JSON.parse(text(await client.callTool({ name: 'get_signature_request', arguments: { id: created.id } })))).toMatchObject({ id: created.id, status: 'awaiting_signer' });

    const refused = await client.callTool({ name: 'create_signature_request', arguments: { file: 'file_x', file_path: pdfPath, signer: { name: 'Example Signer' } } });
    expect(refused.isError).toBe(true);
    const missing = await client.callTool({ name: 'get_signature_request', arguments: { id: 'sr_doesnotexist' } });
    expect([missing.isError, text(missing)]).toEqual([true, expect.stringContaining('resource_missing')]);
  });

  it('starts with no key, gets one a person approves, and keeps it for the next start', async () => {
    const context = startScenario(app, 1609);
    await seedPriceList(context);
    const signed = await seedSignedInAccount(app, context);
    const configDirectory = await mkdtemp(join(tmpdir(), 'paperful-mcp-config-'));
    const client = await connectAgent(await openTestKeys({ PAPERFUL_CONFIG_DIR: configDirectory }));
    const quoteArguments = { page_count: 2, signer: { name: 'Example Signer' } };
    const early = await client.callTool({ name: 'create_quote', arguments: quoteArguments });
    expect([early.isError, text(early)]).toEqual([true, expect.stringContaining('create_api_key')]);

    const asked = JSON.parse(text(await client.callTool({ name: 'create_api_key', arguments: { name: 'Agent project' } }))) as { approval_url: string };
    expect(JSON.stringify(asked)).not.toContain('pfp_test_');
    expect(JSON.parse(text(await client.callTool({ name: 'get_api_key' })))).toMatchObject({ status: 'pending' });

    const approval = new URLSearchParams(new URL(asked.approval_url).hash.slice(1)).get('approval');
    expect((await callDashboard(app, { method: 'POST', path: '/test/api_key_approvals/approve' }, { token: signed.token, json: { approval } })).status).toBe(200);
    const savedTo = join(configDirectory, 'config.json');
    expect(JSON.parse(text(await client.callTool({ name: 'get_api_key' })))).toMatchObject({ status: 'active', key: expect.stringMatching(/^pfp_test_/u), saved_to: savedTo });
    expect((await stat(savedTo)).mode & 0o777).toBe(0o600);
    expect((await client.callTool({ name: 'create_quote', arguments: quoteArguments })).isError).not.toBe(true);

    const restarted = await connectAgent(await openTestKeys({ PAPERFUL_CONFIG_DIR: configDirectory }));
    expect((await restarted.callTool({ name: 'create_quote', arguments: quoteArguments })).isError).not.toBe(true);
  });
});

// The Rust SDK is a separate program, so the API app is served on a local
// port for it: each request is handed to the in-process app as it
// arrives (the upload body streamed through). /deliveries runs the
// webhooks consumer and returns what reached the receiver, with the test
// clock's time, for the program to verify.
type Bridge = { readonly server: Server; readonly url: string };

async function answerFromApp(incoming: IncomingMessage, outgoing: ServerResponse, url: string): Promise<void> {
  const headers = new Headers();
  for (const [name, value] of Object.entries(incoming.headers)) if (typeof value === 'string') headers.set(name, value);
  const hasBody = incoming.method !== 'GET' && incoming.method !== 'HEAD';
  const body = hasBody ? (Readable.toWeb(incoming) as ReadableStream<Uint8Array>) : null;
  const response = await app.api.request(new Request(url, { method: incoming.method ?? 'GET', headers, body, ...(hasBody ? { duplex: 'half' } : {}) }));
  outgoing.writeHead(response.status, Object.fromEntries(response.headers));
  outgoing.end(new Uint8Array(await response.arrayBuffer()));
}

async function startBridge(deliveries: Delivery[]): Promise<Bridge> {
  const server = createServer((incoming, outgoing) => {
    const url = `http://127.0.0.1${incoming.url ?? '/'}`;
    const answer = async (): Promise<void> => {
      if (incoming.url !== '/deliveries') return answerFromApp(incoming, outgoing, url);
      await app.webhooks.drain();
      const nowSeconds = Math.floor(app.clock.now().getTime() / 1000);
      outgoing.writeHead(200, { 'content-type': 'application/json' });
      outgoing.end(JSON.stringify({ now_seconds: nowSeconds, deliveries: deliveries.map((delivery) => ({ headers: Object.fromEntries(delivery.headers), body: delivery.text })) }));
    };
    answer().catch((error: unknown) => {
      outgoing.writeHead(500);
      outgoing.end(String(error));
    });
  });
  await new Promise<void>((resolve) => { server.listen(0, '127.0.0.1', resolve); });
  return { server, url: `http://127.0.0.1:${String((server.address() as AddressInfo).port)}` };
}

type ProgramRun = { readonly code: number | null; readonly stdout: string; readonly stderr: string };

// Asynchronous: the bridge answers in this process while the program runs.
async function runRustProgram(env: Record<string, string>): Promise<ProgramRun> {
  const child = spawn('cargo', ['run', '--quiet', '--locked', '--manifest-path', 'packages/rust/Cargo.toml', '--example', 'devtools_end_to_end'], { env: { ...process.env, ...env } });
  let stdout = '';
  let stderr = '';
  child.stdout.setEncoding('utf8');
  child.stderr.setEncoding('utf8');
  child.stdout.on('data', (chunk: string) => { stdout += chunk; });
  child.stderr.on('data', (chunk: string) => { stderr += chunk; });
  const code = await new Promise<number | null>((resolve) => { child.on('close', resolve); });
  return { code, stdout, stderr };
}

const rustSummarySchema = z.object({
  endpoint_secret_prefix: z.string(),
  created: z.object({ id: z.string(), status: z.string(), metadata: z.record(z.string(), z.unknown()), currency: z.string(), signer_url: z.boolean() }),
  retrieved_status: z.string(),
  advanced: z.object({ status: z.string(), outcome: z.string().nullable() }),
  event_types: z.array(z.string()),
  listed: z.number(),
  missing: z.unknown(),
  empty_events: z.unknown(),
  verified: z.array(z.object({ type: z.string(), object_id: z.string().nullable(), tampered: z.string().nullable() })),
  last: z.object({ id: z.string(), timestamp: z.number(), body: z.string(), rust_signature: z.string() }),
  balance: z.string(),
});

describe('Rust SDK against the API', () => {
  // Breaks when the Rust SDK falls behind the API (types, multipart,
  // pagination, errors) or verifies differently from the way the API and
  // the TypeScript SDK sign. The first run compiles the program; pnpm
  // test:rust, run before pnpm test in CI, has built it already.
  it('creates a request from a file on disk, polls it, and receives and verifies the webhook', async () => {
    const { account, pdfPath } = await arrange(1605);
    const deliveries = receiveAt(RECEIVER_URL);
    const bridge = await startBridge(deliveries);
    try {
      const run = await runRustProgram({
        PAPERFUL_KEY: account.testKey.raw, PAPERFUL_API_URL: bridge.url, PAPERFUL_PDF: pdfPath,
        PAPERFUL_RECEIVER_URL: RECEIVER_URL, PAPERFUL_DELIVERIES_URL: `${bridge.url}/deliveries`,
      });
      expect(run.code, run.stderr).toBe(0);
      const summary = rustSummarySchema.parse(JSON.parse(run.stdout));
      expect(summary.endpoint_secret_prefix).toBe('whsec_');
      expect(summary.created).toMatchObject({ status: 'awaiting_signer', metadata: { ref: 'rust-e2e' }, currency: 'usd', signer_url: true });
      expect([summary.retrieved_status, summary.advanced]).toEqual(['awaiting_signer', { status: 'completed', outcome: 'signed' }]);
      expect(summary.event_types).toEqual(['signature_request.created', 'signature_request.updated', 'signature_request.completed']);
      expect(summary.listed).toBe(1);
      expect(summary.missing).toEqual({ status: 404, code: 'resource_missing', known: true });
      // An empty enabled_events reaches the API as [] and is refused; sent
      // as no field, the create would subscribe to every event type.
      const emptyRefused = { status: 400, code: 'parameter_invalid', param: 'enabled_events' };
      expect(summary.empty_events).toEqual({ create: emptyRefused, update: emptyRefused });
      expect(summary.verified).toEqual(['signature_request.created', 'signature_request.updated', 'signature_request.completed'].map((type) => ({ type, object_id: summary.created.id, tampered: 'no_matching_signature' })));
      // What the Rust SDK signs is what the API signed (the TypeScript
      // SDK's own test checks it against the API the same way, and the
      // Rust unit tests against a TypeScript signature).
      const last = deliveries.at(-1);
      expect([summary.last.id, summary.last.body]).toEqual([last?.headers.get('webhook-id'), last?.text]);
      expect(summary.last.rust_signature).toBe(last?.headers.get('webhook-signature'));
      expect(summary.balance).toBe('balance');
    } finally {
      await new Promise((resolve) => { bridge.server.close(resolve); });
    }
  }, 600_000);
});
