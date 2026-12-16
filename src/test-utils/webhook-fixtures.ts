// Webhook test fixtures (unit 4): an endpoint registered through the API
// with a stand-in receiver behind its URL, and a request created through
// the API, so tests exercise the real event path end to end.
import { expect } from 'vitest';
import { signStandardWebhook } from '@/crypto/crypto-contract';
import { makePlainPDF, pdfBlob } from '@/test-utils/make-documents';
import type { TestApp } from '@/test-utils/setup-app';
import type { TestClient } from '@/test-utils/test-client';

export type ReceivedWebhook = { readonly headers: Headers; readonly text: string; readonly json: Record<string, unknown> };

export type Receiver = {
  readonly endpointID: string;
  readonly secret: string;
  readonly url: string;
  readonly received: ReceivedWebhook[];
  // The status the receiver answers with; 200 unless a test changes it.
  status: number;
};

// Registers an endpoint at url through the API and answers its deliveries.
export async function registerReceiver(app: TestApp, client: TestClient, endpoint: { readonly url: string; readonly payloadStyle?: 'rich' | 'doorbell'; readonly events?: readonly string[] }): Promise<Receiver> {
  const response = await client.post('/v1/webhook_endpoints', {
    json: { url: endpoint.url, payload_style: endpoint.payloadStyle ?? 'rich', enabled_events: endpoint.events ?? ['*'] },
  });
  expect(response.status, JSON.stringify(response.body)).toBe(201);
  const receiver: Receiver = { endpointID: String(response.body['id']), secret: String(response.body['secret']), url: endpoint.url, received: [], status: 200 };
  app.fetcher.handlers.set(endpoint.url, async (request) => {
    const text = await request.text();
    receiver.received.push({ headers: request.headers, text, json: JSON.parse(text) as Record<string, unknown> });
    return new Response('ok', { status: receiver.status });
  });
  return receiver;
}

// A request created through the API with a two-page PDF.
export async function createRequestThroughAPI(client: TestClient, options: { readonly metadata?: Readonly<Record<string, string>>; readonly fields?: Readonly<Record<string, string>> } = {}): Promise<string> {
  const form = new FormData();
  form.set('file', pdfBlob(makePlainPDF(2)));
  form.set('signer[name]', 'Test Signer');
  for (const [key, value] of Object.entries(options.metadata ?? {})) form.set(`metadata[${key}]`, value);
  for (const [key, value] of Object.entries(options.fields ?? {})) form.set(key, value);
  const response = await client.post('/v1/signature_requests', { form });
  expect(response.status, JSON.stringify(response.body)).toBe(201);
  return String(response.body['id']);
}

// The webhook-signature header our signer would compute for this delivery
// with the endpoint's secret, as any Standard Webhooks library checks it.
export async function expectedSignature(receiver: Receiver, delivery: ReceivedWebhook): Promise<string> {
  return signStandardWebhook(receiver.secret, {
    id: delivery.headers.get('webhook-id') ?? '', timestamp: Number(delivery.headers.get('webhook-timestamp')), body: new TextEncoder().encode(delivery.text),
  });
}
