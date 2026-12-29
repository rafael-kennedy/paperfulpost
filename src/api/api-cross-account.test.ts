// Every caller route, called by account B's key on account A's objects:
// each answers 404 resource_missing and changes nothing, while A's own key
// gets through (the positive control). Lists, request logs and the balance
// never show B anything of A's.
import { describe, expect, it } from 'vitest';
import { seedAccount, seedEvent, seedPriceList, seedRequest, seedWebhookEndpoint } from '@/seed/scenarios/scenario-builders';
import { startScenario } from '@/test-utils/scenario';
import { useTestApp } from '@/test-utils/setup-app';
import { createTestClient, errorCode, type TestClient } from '@/test-utils/test-client';
import { makePlainPDF, pdfBlob } from '@/test-utils/make-documents';

const app = useTestApp();

type Objects = { readonly open: string; readonly done: string; readonly file: string; readonly endpoint: string; readonly event: string };
type Call = { readonly name: string; readonly method: 'get' | 'post' | 'delete'; readonly path: (o: Objects) => string; readonly json?: (o: Objects) => unknown; readonly ownerStatus: number };

const signer = { name: 'Test Signer' };
const PDF_URL = 'https://docs.caller-fixture.net/contract.pdf';
const CALLS: readonly Call[] = [
  { name: 'retrieve request', method: 'get', path: (o) => `/v1/signature_requests/${o.open}`, ownerStatus: 200 },
  { name: 'create request with the file', method: 'post', path: () => '/v1/signature_requests', json: (o) => ({ file: o.file, signer }), ownerStatus: 201 },
  { name: 'create request with the endpoint', method: 'post', path: () => '/v1/signature_requests', json: (o) => ({ signer, webhook_endpoint: o.endpoint, file: PDF_URL }), ownerStatus: 201 },
  { name: 'quote with the file', method: 'post', path: () => '/v1/quotes', json: (o) => ({ file: o.file, signer }), ownerStatus: 200 },
  { name: 'update metadata', method: 'post', path: (o) => `/v1/signature_requests/${o.open}/metadata`, json: () => ({ metadata: { ref: 'changed' } }), ownerStatus: 200 },
  { name: 'rotate signer link', method: 'post', path: (o) => `/v1/signature_requests/${o.open}/signer_link`, ownerStatus: 200 },
  { name: 'cancel', method: 'post', path: (o) => `/v1/signature_requests/${o.open}/cancel`, ownerStatus: 200 },
  { name: 'delete data', method: 'post', path: (o) => `/v1/signature_requests/${o.done}/delete_data`, ownerStatus: 200 },
  // The owner's own request has no original in a sleeve yet: 409.
  { name: 'extend original', method: 'post', path: (o) => `/v1/signature_requests/${o.done}/extend_original`, json: () => ({ hold_days: 30 }), ownerStatus: 409 },
  {
    name: 'release original', method: 'post', path: (o) => `/v1/signature_requests/${o.done}/release_original`,
    json: () => ({ to: { name: 'Test Receiver', line1: '1 Synthetic Way', city: 'Testville', state: 'KY', postal_code: '40403' } }), ownerStatus: 409,
  },
  { name: 'retrieve file', method: 'get', path: (o) => `/v1/files/${o.file}`, ownerStatus: 200 },
  { name: 'retrieve endpoint', method: 'get', path: (o) => `/v1/webhook_endpoints/${o.endpoint}`, ownerStatus: 200 },
  { name: 'update endpoint', method: 'post', path: (o) => `/v1/webhook_endpoints/${o.endpoint}`, json: () => ({ enabled_events: ['signature_request.completed'] }), ownerStatus: 200 },
  { name: 'delete endpoint', method: 'delete', path: (o) => `/v1/webhook_endpoints/${o.endpoint}`, ownerStatus: 200 },
  { name: 'retrieve event', method: 'get', path: (o) => `/v1/events/${o.event}`, ownerStatus: 200 },
  { name: 'resend event', method: 'post', path: (o) => `/v1/events/${o.event}/resend`, ownerStatus: 202 },
  { name: 'advance request', method: 'post', path: (o) => `/v1/test_helpers/signature_requests/${o.open}/advance`, json: () => ({ status: 'processing' }), ownerStatus: 200 },
];

async function arrange(): Promise<{ owner: TestClient; other: TestClient; objects: Objects; requestRows: () => Promise<unknown[]> }> {
  const context = startScenario(app, 41);
  await seedPriceList(context);
  const accountA = await seedAccount(context);
  const accountB = await seedAccount(context);
  const owner = createTestClient(app, accountA.testKey.raw);
  const pdf = makePlainPDF(1);
  app.fetcher.handlers.set(PDF_URL, () => new Response(new Uint8Array(pdf), { headers: { 'content-type': 'application/pdf' } }));
  const open = await seedRequest(context, accountA, { status: 'awaiting_signer' });
  const done = await seedRequest(context, accountA, { status: 'completed' });
  const form = new FormData();
  form.set('file', pdfBlob(pdf));
  const file = await owner.post('/v1/files', { form });
  const endpoint = await seedWebhookEndpoint(context, { accountID: accountA.accountID, mode: 'test' });
  const event = await seedEvent(context, open, accountA);
  const objects = { open: open.requestID, done: done.requestID, file: String(file.body['id']), endpoint: endpoint.endpointID, event: event.eventID };
  const requestRows = async () => app.sql(`select * from requests order by id`);
  return { owner, other: createTestClient(app, accountB.testKey.raw), objects, requestRows };
}

async function send(client: TestClient, call: Call, objects: Objects) {
  const json = call.json?.(objects);
  return client[call.method](call.path(objects), json === undefined ? {} : { json });
}

describe('cross-account isolation', () => {
  it.each(CALLS)('$name: B gets 404 on A\'s object and nothing changes', async (call) => {
    const { other, objects, requestRows } = await arrange();
    const before = await requestRows();
    const response = await send(other, call, objects);
    expect([response.status, errorCode(response)]).toEqual([404, 'resource_missing']);
    expect(await requestRows()).toEqual(before);
  });

  it.each(CALLS)('$name: A\'s own key gets through', async (call) => {
    const { owner, objects } = await arrange();
    const response = await send(owner, call, objects);
    expect(response.status, JSON.stringify(response.body)).toBe(call.ownerStatus);
  });

  it('lists, request logs and the balance show B nothing of A\'s', async () => {
    const { owner, other, objects } = await arrange();
    expect((await owner.get('/v1/balance')).body['refundable']).toBeGreaterThan(0);
    for (const path of ['/v1/signature_requests', '/v1/webhook_endpoints', '/v1/events']) {
      expect((await other.get(path)).body['data'], path).toEqual([]);
    }
    expect((await other.get(`/v1/signature_requests?metadata[caller_ref]=ref-1000`)).body['data']).toEqual([]);
    const balance = await other.get('/v1/balance');
    expect([balance.body['refundable'], balance.body['settled']]).toEqual([0, { current_month: 0, all_time: 0 }]);
    const logs = await other.get('/v1/request_logs');
    const paths = (logs.body['data'] as { path: string }[]).map((row) => row.path).sort();
    expect(paths).toEqual(['/v1/balance', '/v1/events', '/v1/signature_requests', '/v1/signature_requests', '/v1/webhook_endpoints']);
    expect(JSON.stringify(logs.body)).not.toContain(objects.file);
  });
});
