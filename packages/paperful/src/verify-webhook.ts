// Standard Webhooks verification (standardwebhooks.com): HMAC-SHA256 over
// "id.timestamp.body" with the endpoint's whsec_ secret, compared in
// constant time against every v1 signature in the header. Uses WebCrypto
// only, so it runs on Node, Workers, Deno and in browsers. Hand written
// and tested against the spec's published vector; a library that follows
// the same standard verifies our deliveries as well.
import { PaperfulWebhookError } from './paperful-error.ts';
import type { components } from './generated/paperful-api.ts';

export type WebhookHeaders = Headers | Readonly<Record<string, string | readonly string[] | undefined>>;

// A rich delivery is the event; a doorbell delivery is the short form
// (api.md, Three ways to hear about changes). Clients must ignore
// unknown fields.
export type WebhookEvent = components['schemas']['Event'];
export type DoorbellEvent = { readonly id: string; readonly type: string; readonly object_id: string; readonly created: string; readonly metadata: Readonly<Record<string, unknown>> };
export type WebhookDelivery = WebhookEvent | DoorbellEvent;

export type VerifyWebhookOptions = {
  // One secret, or several while a secret is being rotated.
  readonly secret: string | readonly string[];
  // Seconds either side of now a timestamp may differ. Default 300.
  readonly toleranceSeconds?: number;
  // Seconds since the epoch; for tests.
  readonly nowSeconds?: number;
};

const SECRET_PREFIX = 'whsec_';
const encoder = new TextEncoder();

function readHeader(headers: WebhookHeaders, name: string): string | null {
  if (headers instanceof Headers) return headers.get(name);
  const found = Object.entries(headers).find(([key]) => key.toLowerCase() === name);
  const value = found?.[1];
  if (Array.isArray(value)) return value.join(' ');
  return typeof value === 'string' ? value : null;
}

function decodeBase64(text: string): Uint8Array<ArrayBuffer> {
  const binary = atob(text);
  return Uint8Array.from(binary, (character) => character.charCodeAt(0));
}

function encodeBase64(bytes: Uint8Array): string {
  return btoa(String.fromCharCode(...bytes));
}

async function sign(secret: string, content: Uint8Array<ArrayBuffer>): Promise<string> {
  if (!secret.startsWith(SECRET_PREFIX)) throw new PaperfulWebhookError('secret_invalid');
  let keyBytes: Uint8Array<ArrayBuffer>;
  try {
    keyBytes = decodeBase64(secret.slice(SECRET_PREFIX.length));
  } catch {
    throw new PaperfulWebhookError('secret_invalid');
  }
  const key = await crypto.subtle.importKey('raw', keyBytes, { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  return encodeBase64(new Uint8Array(await crypto.subtle.sign('HMAC', key, content)));
}

function joinContent(id: string, timestamp: string, body: Uint8Array): Uint8Array<ArrayBuffer> {
  const prefix = encoder.encode(`${id}.${timestamp}.`);
  const content = new Uint8Array(prefix.length + body.length);
  content.set(prefix);
  content.set(body, prefix.length);
  return content;
}

// Both are the same length base64 text, or differ at once; the loop does
// not stop at the first different character.
function equalConstantTime(left: string, right: string): boolean {
  if (left.length !== right.length) return false;
  let difference = 0;
  for (let position = 0; position < left.length; position += 1) difference |= left.charCodeAt(position) ^ right.charCodeAt(position);
  return difference === 0;
}

function toBytes(payload: string | Uint8Array): Uint8Array<ArrayBuffer> {
  return typeof payload === 'string' ? encoder.encode(payload) : new Uint8Array(payload);
}

// The "v1,<signature>" header value for a message: what a handler test or
// a local forwarder signs with.
export async function signWebhook(secret: string, message: { readonly id: string; readonly timestamp: number; readonly body: string | Uint8Array }): Promise<string> {
  return `v1,${await sign(secret, joinContent(message.id, String(message.timestamp), toBytes(message.body)))}`;
}

// The three headers a delivery carries, for a test of the caller's handler.
export async function createWebhookHeaders(secret: string, message: { readonly id: string; readonly timestamp: number; readonly body: string | Uint8Array }): Promise<Record<string, string>> {
  return { 'webhook-id': message.id, 'webhook-timestamp': String(message.timestamp), 'webhook-signature': await signWebhook(secret, message) };
}

type DeliveryHeaders = { readonly id: string; readonly timestamp: string; readonly signatures: string };

function readDeliveryHeaders(headers: WebhookHeaders): DeliveryHeaders {
  const id = readHeader(headers, 'webhook-id');
  const timestamp = readHeader(headers, 'webhook-timestamp');
  const signatures = readHeader(headers, 'webhook-signature');
  if (id === null || timestamp === null || signatures === null) throw new PaperfulWebhookError('missing_headers');
  return { id, timestamp, signatures };
}

function checkTimestamp(timestamp: string, options: VerifyWebhookOptions): void {
  if (!/^\d{1,12}$/u.test(timestamp)) throw new PaperfulWebhookError('timestamp_invalid');
  const now = options.nowSeconds ?? Math.floor(Date.now() / 1000);
  if (Math.abs(now - Number(timestamp)) > (options.toleranceSeconds ?? 300)) throw new PaperfulWebhookError('timestamp_outside_tolerance');
}

// True when any v1 signature in the header matches any secret. Every
// comparison runs, so timing does not show which one matched.
async function matchesAnySignature(content: Uint8Array<ArrayBuffer>, header: string, secret: string | readonly string[]): Promise<boolean> {
  const secrets = typeof secret === 'string' ? [secret] : secret;
  if (secrets.length === 0) throw new PaperfulWebhookError('secret_invalid');
  const received = header.split(' ').flatMap((entry) => (entry.startsWith('v1,') ? [entry.slice(3)] : []));
  let matched = false;
  for (const candidateSecret of secrets) {
    const expected = await sign(candidateSecret, content);
    for (const candidate of received) matched = equalConstantTime(candidate, expected) || matched;
  }
  return matched;
}

// Checks the signature and the timestamp, then returns the parsed body.
// payload must be the raw body exactly as received, not re-serialized JSON.
export async function verifyWebhook(payload: string | Uint8Array, headers: WebhookHeaders, options: VerifyWebhookOptions): Promise<WebhookDelivery> {
  const delivery = readDeliveryHeaders(headers);
  checkTimestamp(delivery.timestamp, options);
  const body = toBytes(payload);
  if (!(await matchesAnySignature(joinContent(delivery.id, delivery.timestamp, body), delivery.signatures, options.secret))) throw new PaperfulWebhookError('no_matching_signature');
  try {
    return JSON.parse(new TextDecoder().decode(body)) as WebhookDelivery;
  } catch {
    throw new PaperfulWebhookError('body_invalid');
  }
}
