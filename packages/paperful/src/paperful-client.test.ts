// The client's behavior over a fake fetch: what a caller relies on without
// reading the code. The real API is exercised in src/devtools.
import { describe, expect, it } from 'vitest';
import { createPaperful, type PaperfulOptions } from './paperful-client.ts';
import { PaperfulConnectionError, PaperfulError, PaperfulWebhookError } from './paperful-error.ts';
import { createWebhookHeaders } from './verify-webhook.ts';

type Seen = { readonly url: URL; readonly method: string; readonly headers: Headers; readonly body: string };

function json(status: number, body: unknown, headers: Record<string, string> = {}): Response {
  return new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json', ...headers } });
}

function setup(answers: (() => Response | Promise<Response>)[], options: PaperfulOptions = {}) {
  const seen: Seen[] = [];
  const waits: number[] = [];
  const fetcher: typeof fetch = async (input, init) => {
    const request = new Request(input, init);
    seen.push({ url: new URL(request.url), method: request.method, headers: request.headers, body: await request.text() });
    const next = answers.shift();
    if (next === undefined) throw new TypeError('no answer left');
    return next();
  };
  const client = createPaperful('pfp_test_example', { baseURL: 'https://api.example.test', fetch: fetcher, sleep: async (ms) => { waits.push(ms); }, ...options });
  return { client, seen, waits };
}

const REQUEST = { id: 'sr_1', object: 'signature_request' };
const ERROR_500 = { error: { type: 'api_error', code: 'internal_error', message: 'try again', param: null, doc_url: 'https://docs.example.test/errors#internal_error', request_id: 'req_1' } };

describe('paperful client', () => {
  it('sends auth, the dated version and an idempotency key that survives a retry', async () => {
    const { client, seen, waits } = setup([() => json(500, ERROR_500), () => json(503, ERROR_500), () => json(201, REQUEST)]);
    expect(await client.signatureRequests.create({ file: 'file_1', signer: { name: 'Example Signer' } })).toEqual(REQUEST);
    expect(seen).toHaveLength(3);
    expect(seen[0]?.headers.get('authorization')).toBe('Bearer pfp_test_example');
    expect(seen[0]?.headers.get('paperful-version')).toBe('2027-01-15');
    const keys = new Set(seen.map((call) => call.headers.get('idempotency-key')));
    expect(keys.size).toBe(1);
    expect(keys.has(null)).toBe(false);
    expect(waits).toHaveLength(2);
  });

  it('does not retry a refusal, and maps the error body', async () => {
    const { client, seen } = setup([() => json(400, { error: { type: 'invalid_request_error', code: 'address_undeliverable', message: 'Check line1.', param: 'signer.address.line1', doc_url: 'https://docs.example.test/errors#address_undeliverable', request_id: 'req_9' } })]);
    const failure = await client.signatureRequests.retrieve('sr_1').catch((error: unknown) => error);
    expect(failure).toBeInstanceOf(PaperfulError);
    expect(failure).toMatchObject({ status: 400, code: 'address_undeliverable', param: 'signer.address.line1', requestID: 'req_9', docURL: 'https://docs.example.test/errors#address_undeliverable' });
    expect(seen).toHaveLength(1);
  });

  // Breaks when an ID can change the route: `.` and `..` collapsed by URL
  // parsing (an update would become a create), or `/`, `?`, `#`, `%` and
  // whitespace read as syntax. Refused before any request; any other ID is
  // one percent-encoded segment.
  it('refuses an ID that could change the route and encodes the rest', async () => {
    const { client, seen } = setup([() => json(200, REQUEST)]);
    for (const id of ['', '.', '..', 'sr_1/cancel', 'sr_1?x=1', 'sr_1#x', '%2E%2E', 'sr 1', 'sr_1\n']) {
      await expect(client.webhookEndpoints.update(id, { url: 'https://example.test/h' })).rejects.toThrow(/^An ID is not empty/u);
      await expect(client.signatureRequests.retrieve(id)).rejects.toThrow(/^An ID is not empty/u);
    }
    expect(seen).toHaveLength(0);
    // URL parsing reads a backslash as a slash; encoded, it stays in the ID.
    await client.signatureRequests.retrieve('sr_1\\cancel');
    expect(seen[0]?.url.pathname).toBe('/v1/signature_requests/sr_1%5Ccancel');
  });

  it('retries a key still in use and honors Retry-After', async () => {
    const inUse = { error: { type: 'invalid_request_error', code: 'idempotency_key_in_use', message: 'wait', param: null, doc_url: '', request_id: 'r' } };
    const { client, waits } = setup([() => json(409, inUse, { 'retry-after': '3' }), () => json(200, REQUEST)]);
    await client.signatureRequests.cancel('sr_1');
    expect(waits).toEqual([3000]);
  });

  it('retries a replayable upload but sends a one-shot stream once', async () => {
    const pdf = new Uint8Array([37, 80, 68, 70]);
    const retried = setup([() => json(502, ERROR_500), () => json(201, REQUEST)]);
    await retried.client.signatureRequests.create({ file: pdf, signer: { name: 'Example Signer' } });
    expect(retried.seen).toHaveLength(2);
    expect(retried.seen[1]?.headers.get('content-type')).toMatch(/^multipart\/form-data; boundary=/u);
    expect(retried.seen[1]?.body).toContain('%PDF');

    async function* once(): AsyncGenerator<Uint8Array> {
      await Promise.resolve();
      yield pdf;
    }
    const single = setup([() => { throw new TypeError('connection reset'); }]);
    const failure = await single.client.signatureRequests.create({ file: once(), signer: { name: 'Example Signer' } }).catch((error: unknown) => error);
    expect(failure).toBeInstanceOf(PaperfulConnectionError);
    expect(single.seen).toHaveLength(1);
  });

  it('walks every page and sends filters in bracket form', async () => {
    const page1 = { object: 'list', data: [{ id: 'sr_3' }, { id: 'sr_2' }], has_more: true };
    const page2 = { object: 'list', data: [{ id: 'sr_1' }], has_more: false };
    const { client, seen } = setup([() => json(200, page1), () => json(200, page2)]);
    const ids: string[] = [];
    for await (const request of client.signatureRequests.list({ status: 'completed', created: { gte: '2027-01-01' }, metadata: { ref: 'a b' }, limit: 2 })) ids.push(request.id);
    expect(ids).toEqual(['sr_3', 'sr_2', 'sr_1']);
    expect(seen[0]?.url.search).toBe('?status=completed&created%5Bgte%5D=2027-01-01&metadata%5Bref%5D=a+b&limit=2');
    expect(seen[1]?.url.searchParams.get('starting_after')).toBe('sr_2');
    expect(seen.every((call) => call.method === 'GET' && call.headers.get('idempotency-key') === null)).toBe(true);
  });

  // The quickstart passes { secret: process.env.PAPERFUL_LOCAL_SECRET }; an
  // unset variable must not replace the client's secret with nothing and
  // turn a verification into a TypeError (verify-33, V33-9).
  it('ignores an undefined secret override', async () => {
    const secret = 'whsec_MfKQ9r8GKYqrTwjUPD8ILPZIo2LaLaSw';
    const body = '{"id":"evt_1"}';
    const nowSeconds = 1_800_000_000;
    const headers = await createWebhookHeaders(secret, { id: 'evt_1', timestamp: nowSeconds, body });
    const withSecret = createPaperful('pfp_test_example', { webhookSecret: secret });
    expect(await withSecret.webhooks.verify(body, headers, { secret: undefined, nowSeconds })).toEqual({ id: 'evt_1' });
    const without = createPaperful('pfp_test_example');
    await expect(without.webhooks.verify(body, headers, { secret: undefined, nowSeconds })).rejects.toBeInstanceOf(PaperfulWebhookError);
  });
});
