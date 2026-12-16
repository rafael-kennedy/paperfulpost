// WebCrypto only: runs unchanged in Workers and Node (no library, A8).
import { createAppError } from '@/errors/app-error';

const encoder = new TextEncoder();

export function encodeBase64URL(bytes: Uint8Array): string {
  let binary = '';
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary).replaceAll('+', '-').replaceAll('/', '_').replace(/=+$/u, '');
}

export function decodeBase64URL(text: string): Uint8Array {
  const padded = text.replaceAll('-', '+').replaceAll('_', '/') + '='.repeat((4 - (text.length % 4)) % 4);
  const binary = atob(padded);
  const bytes = new Uint8Array(binary.length);
  for (let index = 0; index < binary.length; index += 1) bytes[index] = binary.charCodeAt(index);
  return bytes;
}

export function generateRandomToken(byteLength = 32): string {
  return encodeBase64URL(crypto.getRandomValues(new Uint8Array(byteLength)));
}

async function importHMACKey(secret: string, hash: 'SHA-256' | 'SHA-1'): Promise<CryptoKey> {
  return crypto.subtle.importKey('raw', encoder.encode(secret), { name: 'HMAC', hash }, false, ['sign', 'verify']);
}

// True when signature is computeHMAC(secret, message), compared in
// constant time by WebCrypto.
export async function verifyHMAC(secret: string, message: string, signature: string): Promise<boolean> {
  let bytes: Uint8Array;
  try {
    bytes = decodeBase64URL(signature);
  } catch {
    return false;
  }
  return crypto.subtle.verify('HMAC', await importHMACKey(secret, 'SHA-256'), new Uint8Array(bytes), encoder.encode(message));
}

export async function computeHMAC(secret: string, message: string): Promise<string> {
  const key = await importHMACKey(secret, 'SHA-256');
  const signature = await crypto.subtle.sign('HMAC', key, encoder.encode(message));
  return encodeBase64URL(new Uint8Array(signature));
}

// A small JSON value signed with an HMAC key: "{payload}.{signature}",
// both base64url. Used for the signer session cookie and the 5-minute
// download link (unit 3); neither is encrypted, so neither holds a secret.
export async function createSignedValue(secret: string, value: unknown): Promise<string> {
  const payload = encodeBase64URL(encoder.encode(JSON.stringify(value)));
  return `${payload}.${await computeHMAC(secret, payload)}`;
}

// The value, checked by readShape, or null when the signature does not
// match or the payload cannot be read.
export async function readSignedValue<T>(secret: string, signed: string, readShape: (raw: unknown) => T | null): Promise<T | null> {
  const [payload, signature, ...rest] = signed.split('.');
  if (payload === undefined || signature === undefined || rest.length > 0) return null;
  if (!(await verifyHMAC(secret, payload, signature))) return null;
  try {
    return readShape(JSON.parse(new TextDecoder().decode(decodeBase64URL(payload))));
  } catch {
    return null;
  }
}

const BASE62 = '0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz';

// Public object IDs: a typed prefix (sr_, file_, evt_, we_, qt_, req_) and
// 22 base62 characters, about 130 random bits. IDs are not secrets; their
// width only keeps them from colliding or being guessed in bulk.
export function createPublicID(prefix: string): string {
  // 248 is the largest multiple of 62 under 256, so rejection keeps the
  // characters uniform.
  const characters: string[] = [];
  while (characters.length < 22) {
    for (const byte of crypto.getRandomValues(new Uint8Array(32))) {
      if (byte < 248 && characters.length < 22) characters.push(BASE62[byte % 62] ?? '0');
    }
  }
  return `${prefix}_${characters.join('')}`;
}

export async function computeSHA256Hex(bytes: Uint8Array): Promise<string> {
  const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', new Uint8Array(bytes)));
  return [...digest].map((byte) => byte.toString(16).padStart(2, '0')).join('');
}

const CROCKFORD_BASE32 = '0123456789ABCDEFGHJKMNPQRSTVWXYZ';

// A page code or return sheet reference (plan 0001, The stamped document):
// 128 random bits as 26 Crockford base32 characters, the first holding the
// top 3 bits. Digits and capitals only, so it fits QR alphanumeric mode
// and can be typed or read by OCR.
export function createPageCode(): string {
  let value = 0n;
  for (const byte of crypto.getRandomValues(new Uint8Array(16))) value = (value << 8n) | BigInt(byte);
  const characters: string[] = [];
  for (let index = 0; index < 26; index += 1) {
    characters.unshift(CROCKFORD_BASE32[Number(value & 31n)] ?? '0');
    value >>= 5n;
  }
  return characters.join('');
}

function decodeBase64(text: string): Uint8Array {
  const binary = atob(text);
  const bytes = new Uint8Array(binary.length);
  for (let index = 0; index < binary.length; index += 1) bytes[index] = binary.charCodeAt(index);
  return bytes;
}

function encodeBase64(bytes: Uint8Array): string {
  let binary = '';
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary);
}

export type StandardWebhookMessage = { readonly id: string; readonly timestamp: number; readonly body: Uint8Array };

// Standard Webhooks symmetric signing (plan 0002, unit 4): the key is the
// base64 part after whsec_, the signed content is "id.timestamp." and the
// body bytes as sent, and the header value is "v1," and the base64
// HMAC-SHA256. Checked against the spec repository's published vectors.
export async function signStandardWebhook(secret: string, message: StandardWebhookMessage): Promise<string> {
  if (!secret.startsWith('whsec_')) throw createAppError('ERR_CONFIG_INVALID');
  const key = await crypto.subtle.importKey('raw', new Uint8Array(decodeBase64(secret.slice('whsec_'.length))), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  const prefix = encoder.encode(`${message.id}.${String(message.timestamp)}.`);
  const content = new Uint8Array(prefix.length + message.body.length);
  content.set(prefix);
  content.set(message.body, prefix.length);
  return `v1,${encodeBase64(new Uint8Array(await crypto.subtle.sign('HMAC', key, content)))}`;
}
