// WebCrypto only: runs unchanged in Workers and Node (no library).
import { createAppError } from '@/errors/app-error';

const encoder = new TextEncoder();

export function encodeBase64(bytes: Uint8Array): string {
  let binary = '';
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary);
}

export function decodeBase64(text: string): Uint8Array {
  const binary = atob(text);
  const bytes = new Uint8Array(binary.length);
  for (let index = 0; index < binary.length; index += 1) bytes[index] = binary.charCodeAt(index);
  return bytes;
}

// The URL-safe alphabet, unpadded (RFC 4648 section 5).
export function encodeBase64URL(bytes: Uint8Array): string {
  return encodeBase64(bytes).replaceAll('+', '-').replaceAll('/', '_').replace(/=+$/u, '');
}

export function decodeBase64URL(text: string): Uint8Array {
  return decodeBase64(text.replaceAll('-', '+').replaceAll('_', '/') + '='.repeat((4 - (text.length % 4)) % 4));
}

export function generateRandomToken(byteLength = 32): string {
  return encodeBase64URL(crypto.getRandomValues(new Uint8Array(byteLength)));
}

async function importHMACKey(secret: string): Promise<CryptoKey> {
  return crypto.subtle.importKey('raw', encoder.encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign', 'verify']);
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
  return crypto.subtle.verify('HMAC', await importHMACKey(secret), new Uint8Array(bytes), encoder.encode(message));
}

export async function computeHMAC(secret: string, message: string): Promise<string> {
  const key = await importHMACKey(secret);
  const signature = await crypto.subtle.sign('HMAC', key, encoder.encode(message));
  return encodeBase64URL(new Uint8Array(signature));
}

// A small JSON value signed with an HMAC key: "{payload}.{signature}",
// both base64url. Used for the signer session cookie and the 5-minute
// download link; neither is encrypted, so neither holds a secret.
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

// A page code or return sheet reference:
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

export type StandardWebhookMessage = { readonly id: string; readonly timestamp: number; readonly body: Uint8Array };

// Standard Webhooks symmetric signing: the key is the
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

const RECOVERY_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';

// 10 characters from a 32-symbol alphabet, 50 bits. 256 is a multiple of
// 32, so the modulo keeps the characters uniform.
export function generateRecoveryCode(): string {
  return Array.from(crypto.getRandomValues(new Uint8Array(10)), (byte) => RECOVERY_ALPHABET[byte % 32] ?? 'A').join('');
}

function equalInConstantTime(left: string, right: string): boolean {
  if (left.length !== right.length) return false;
  let difference = 0;
  for (let index = 0; index < left.length; index += 1) difference |= left.charCodeAt(index) ^ right.charCodeAt(index);
  return difference === 0;
}

// Workers cap PBKDF2 at 100,000 iterations. The pepper, held only by the
// auth Worker, makes a database dump alone useless for offline guessing.
const PBKDF2_ITERATIONS = 100_000;
const PASSWORD_TAG = 'pbkdf2-sha256-peppered';

async function derivePasswordBits(secret: { password: string; pepper: string }, salt: Uint8Array, iterations: number): Promise<Uint8Array> {
  const peppered = await computeHMAC(secret.pepper, secret.password);
  const material = await crypto.subtle.importKey('raw', encoder.encode(peppered), 'PBKDF2', false, ['deriveBits']);
  const bits = await crypto.subtle.deriveBits({ name: 'PBKDF2', hash: 'SHA-256', salt: new Uint8Array(salt), iterations }, material, 256);
  return new Uint8Array(bits);
}

export async function hashPassword(password: string, pepper: string): Promise<string> {
  const salt = crypto.getRandomValues(new Uint8Array(16));
  const derived = await derivePasswordBits({ password, pepper }, salt, PBKDF2_ITERATIONS);
  return [PASSWORD_TAG, String(PBKDF2_ITERATIONS), encodeBase64URL(salt), encodeBase64URL(derived)].join('$');
}

export async function verifyPassword(password: string, pepper: string, stored: string): Promise<boolean> {
  const [tag, iterationsText, saltText, hashText] = stored.split('$');
  if (tag !== PASSWORD_TAG || iterationsText === undefined || saltText === undefined || hashText === undefined) return false;
  const iterations = Number(iterationsText);
  if (!Number.isInteger(iterations) || iterations < 1 || iterations > PBKDF2_ITERATIONS) return false;
  const derived = await derivePasswordBits({ password, pepper }, decodeBase64URL(saltText), iterations);
  return equalInConstantTime(encodeBase64URL(derived), hashText);
}

// The same work as one verifyPassword, for an email with no account, so
// timing does not tell which emails are registered.
export async function burnPasswordTime(password: string, pepper: string): Promise<void> {
  await derivePasswordBits({ password, pepper }, new Uint8Array(16), PBKDF2_ITERATIONS);
}

const BASE32 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';

// 160 random bits as 32 base32 characters (RFC 4226's recommended size).
export function generateTOTPSecret(): string {
  let bits = '';
  for (const byte of crypto.getRandomValues(new Uint8Array(20))) bits += byte.toString(2).padStart(8, '0');
  let secret = '';
  for (let index = 0; index + 5 <= bits.length; index += 5) secret += BASE32[Number.parseInt(bits.slice(index, index + 5), 2)] ?? 'A';
  return secret;
}

function decodeBase32(secret: string): Uint8Array {
  let bits = '';
  for (const character of secret.replaceAll('=', '').toUpperCase()) {
    const value = BASE32.indexOf(character);
    if (value < 0) throw createAppError('ERR_INVALID_REQUEST');
    bits += value.toString(2).padStart(5, '0');
  }
  const bytes = new Uint8Array(Math.floor(bits.length / 8));
  for (let index = 0; index < bytes.length; index += 1) bytes[index] = Number.parseInt(bits.slice(index * 8, index * 8 + 8), 2);
  return bytes;
}

const TOTP_PERIOD_SECONDS = 30;

// RFC 6238 with SHA-1, 6 digits and 30 second steps, which every
// authenticator app accepts.
export async function computeTOTPCode(secret: string, step: number): Promise<string> {
  const key = await crypto.subtle.importKey('raw', new Uint8Array(decodeBase32(secret)), { name: 'HMAC', hash: 'SHA-1' }, false, ['sign']);
  const counter = new ArrayBuffer(8);
  new DataView(counter).setBigUint64(0, BigInt(step));
  const mac = new Uint8Array(await crypto.subtle.sign('HMAC', key, counter));
  const offset = (mac[mac.length - 1] ?? 0) & 0x0f;
  const binary = (((mac[offset] ?? 0) & 0x7f) << 24) | ((mac[offset + 1] ?? 0) << 16) | ((mac[offset + 2] ?? 0) << 8) | (mac[offset + 3] ?? 0);
  return String(binary % 1_000_000).padStart(6, '0');
}

export function computeTOTPStep(at: Date): number {
  return Math.floor(at.getTime() / 1000 / TOTP_PERIOD_SECONDS);
}

// The accepted step, or null. One step of drift either way; a step at or
// before lastStep is refused, so a code cannot be used twice.
export async function verifyTOTPCode(options: { secret: string; code: string; at: Date; lastStep: number | null }): Promise<number | null> {
  const current = computeTOTPStep(options.at);
  for (const step of [current - 1, current, current + 1]) {
    if (options.lastStep !== null && step <= options.lastStep) continue;
    if (equalInConstantTime(await computeTOTPCode(options.secret, step), options.code)) return step;
  }
  return null;
}

async function importSealingKey(keyBase64URL: string): Promise<CryptoKey> {
  return crypto.subtle.importKey('raw', new Uint8Array(decodeBase64URL(keyBase64URL)), 'AES-GCM', false, ['encrypt', 'decrypt']);
}

// AES-256-GCM under a 32-byte base64url key, as one opaque string
// "nonce.ciphertext", with the purpose bound as additional data so a value
// sealed for one use cannot be opened as another.
export async function sealText(keyBase64URL: string, purpose: string, plaintext: string): Promise<string> {
  const nonce = crypto.getRandomValues(new Uint8Array(12));
  const sealed = await crypto.subtle.encrypt({ name: 'AES-GCM', iv: nonce, additionalData: encoder.encode(purpose) }, await importSealingKey(keyBase64URL), encoder.encode(plaintext));
  return `${encodeBase64URL(nonce)}.${encodeBase64URL(new Uint8Array(sealed))}`;
}

// The text, or null when the value was not sealed under this key and
// purpose, or was altered.
export async function openSealedText(keyBase64URL: string, purpose: string, sealedText: string): Promise<string | null> {
  const [nonce, ciphertext, ...rest] = sealedText.split('.');
  if (nonce === undefined || ciphertext === undefined || rest.length > 0) return null;
  try {
    const opened = await crypto.subtle.decrypt(
      { name: 'AES-GCM', iv: new Uint8Array(decodeBase64URL(nonce)), additionalData: encoder.encode(purpose) },
      await importSealingKey(keyBase64URL),
      new Uint8Array(decodeBase64URL(ciphertext)),
    );
    return new TextDecoder().decode(opened);
  } catch {
    return null;
  }
}
