// pnpm webhooks:receive: the local webhook receiver.
// With pnpm dev, the webhooks Worker sends every delivery here (its
// .dev.vars sets DEV_WEBHOOK_RECEIVER_ORIGIN), whatever URL the endpoint
// names. Each delivery is printed and kept in memory; GET /received returns
// them as JSON (for the Playwright prototype loop), DELETE /received clears
// them. With WEBHOOK_SECRET set to an endpoint's whsec_ secret, each
// signature is checked as a Standard Webhooks library would. Local only:
// it listens on localhost.
//
// It is also the local mailbox: the Workers POST each email to /mail, GET
// /mail returns them and DELETE /mail clears them.
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import { signStandardWebhook } from '@/crypto/crypto-contract';

const PORT = Number(process.env['WEBHOOK_RECEIVER_PORT'] ?? '8790');
const secret = process.env['WEBHOOK_SECRET'];

// raw is the body exactly as sent, for a caller that checks the signature
// itself (the prototype loop test, with its own endpoint's secret).
type Received = { readonly path: string; readonly headers: Record<string, string>; readonly raw: string; readonly body: unknown; readonly signatureValid: boolean | null };
const received: Received[] = [];
const mail: unknown[] = [];

async function readBody(incoming: IncomingMessage): Promise<Uint8Array> {
  const parts: Uint8Array[] = [];
  for await (const part of incoming) {
    const chunk: unknown = part;
    if (chunk instanceof Uint8Array) parts.push(chunk);
  }
  return new Uint8Array(await new Blob(parts.map((chunk) => new Uint8Array(chunk))).arrayBuffer());
}

function readHeader(incoming: IncomingMessage, name: string): string {
  const value = incoming.headers[name];
  return typeof value === 'string' ? value : '';
}

async function checkSignature(incoming: IncomingMessage, body: Uint8Array): Promise<boolean | null> {
  if (secret === undefined) return null;
  const expected = await signStandardWebhook(secret, { id: readHeader(incoming, 'webhook-id'), timestamp: Number(readHeader(incoming, 'webhook-timestamp')), body });
  return readHeader(incoming, 'webhook-signature').split(' ').includes(expected);
}

function parseJSON(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    return text;
  }
}

function answerList(incoming: IncomingMessage, outgoing: ServerResponse, kept: unknown[]): void {
  if (incoming.method === 'DELETE') kept.length = 0;
  outgoing.writeHead(200, { 'content-type': 'application/json' });
  outgoing.end(JSON.stringify(kept));
}

async function keepMail(incoming: IncomingMessage, outgoing: ServerResponse): Promise<void> {
  mail.push(parseJSON(new TextDecoder().decode(await readBody(incoming))));
  outgoing.writeHead(200);
  outgoing.end('ok');
}

createServer((incoming, outgoing) => {
  void (async () => {
    if (incoming.url === '/received') {
      answerList(incoming, outgoing, received);
      return;
    }
    if (incoming.url === '/mail') {
      if (incoming.method === 'POST') await keepMail(incoming, outgoing);
      else answerList(incoming, outgoing, mail);
      return;
    }
    const body = await readBody(incoming);
    const headers = Object.fromEntries(['webhook-id', 'webhook-timestamp', 'webhook-signature', 'paperful-version'].map((name) => [name, readHeader(incoming, name)]));
    const raw = new TextDecoder().decode(body);
    const entry: Received = { path: incoming.url ?? '/', headers, raw, body: parseJSON(raw), signatureValid: await checkSignature(incoming, body) };
    received.push(entry);
    const type = typeof entry.body === 'object' && entry.body !== null && 'type' in entry.body ? String(entry.body.type) : 'unknown';
    console.log(`webhook ${entry.path}: ${type} ${headers['webhook-id'] ?? ''} signature ${String(entry.signatureValid ?? 'not checked')}`);
    outgoing.writeHead(200);
    outgoing.end('ok');
  })();
}).listen(PORT, 'localhost', () => {
  console.log(`Webhook receiver on http://localhost:${String(PORT)} (GET /received lists deliveries).`);
});
