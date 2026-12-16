// WebCrypto only: runs unchanged in Workers and Node (no library, A8).
import { createAppError } from '@/errors/app-error';

const encoder = new TextEncoder();
const decoder = new TextDecoder();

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

const RECOVERY_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';

// 10 characters from a 32-symbol alphabet: 50 bits (C1).
export function generateRecoveryCode(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(10));
  return Array.from(bytes, (byte) => RECOVERY_ALPHABET[byte % 32] ?? 'A').join('');
}

// 8 digits for emailed codes (A5).
export function generateNumericCode(digits = 8): string {
  const values = crypto.getRandomValues(new Uint32Array(digits));
  return Array.from(values, (value) => String(value % 10)).join('');
}

async function importHMACKey(secret: string, hash: 'SHA-256' | 'SHA-1'): Promise<CryptoKey> {
  return crypto.subtle.importKey('raw', encoder.encode(secret), { name: 'HMAC', hash }, false, ['sign']);
}

export async function computeHMAC(secret: string, message: string): Promise<string> {
  const key = await importHMACKey(secret, 'SHA-256');
  const signature = await crypto.subtle.sign('HMAC', key, encoder.encode(message));
  return encodeBase64URL(new Uint8Array(signature));
}

export function equalInConstantTime(left: string, right: string): boolean {
  if (left.length !== right.length) return false;
  let difference = 0;
  for (let index = 0; index < left.length; index += 1) difference |= left.charCodeAt(index) ^ right.charCodeAt(index);
  return difference === 0;
}

// Production Workers cap PBKDF2 at 100,000 iterations (A3); the pepper,
// held only by the auth Worker, makes a database dump alone useless offline.
const PBKDF2_ITERATIONS = 100_000;
const PASSWORD_TAG = 'pbkdf2-sha256-peppered';

async function derivePasswordBits(secret: { password: string; pepper: string }, salt: Uint8Array, iterations: number): Promise<Uint8Array> {
  const { password, pepper } = secret;
  const peppered = await computeHMAC(pepper, password);
  const material = await crypto.subtle.importKey('raw', encoder.encode(peppered), 'PBKDF2', false, ['deriveBits']);
  const bits = await crypto.subtle.deriveBits(
    { name: 'PBKDF2', hash: 'SHA-256', salt: salt.slice().buffer, iterations },
    material,
    256,
  );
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
  const derived = await derivePasswordBits({ password, pepper }, decodeBase64URL(saltText), Number(iterationsText));
  return equalInConstantTime(encodeBase64URL(derived), hashText);
}

// A fixed dummy hash so a sign-in for an unknown email costs the same time.
export async function burnPasswordTime(password: string, pepper: string): Promise<void> {
  await derivePasswordBits({ password, pepper }, new Uint8Array(16), PBKDF2_ITERATIONS);
}

const BASE32 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';

export function generateTOTPSecret(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(20));
  let bits = '';
  for (const byte of bytes) bits += byte.toString(2).padStart(8, '0');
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

export async function computeTOTPCode(secret: string, step: number): Promise<string> {
  const key = await crypto.subtle.importKey('raw', decodeBase32(secret).slice().buffer, { name: 'HMAC', hash: 'SHA-1' }, false, ['sign']);
  const counter = new ArrayBuffer(8);
  new DataView(counter).setBigUint64(0, BigInt(step));
  const mac = new Uint8Array(await crypto.subtle.sign('HMAC', key, counter));
  const offset = (mac[mac.length - 1] ?? 0) & 0x0f;
  const binary =
    (((mac[offset] ?? 0) & 0x7f) << 24) | ((mac[offset + 1] ?? 0) << 16) | ((mac[offset + 2] ?? 0) << 8) | (mac[offset + 3] ?? 0);
  return String(binary % 1_000_000).padStart(6, '0');
}

export function computeTOTPStep(at: Date): number {
  return Math.floor(at.getTime() / 1000 / TOTP_PERIOD_SECONDS);
}

// Returns the accepted step, or null. One step of drift either way; a step
// at or before lastStep is refused so a code cannot be replayed (R2-20).
export async function verifyTOTPCode(options: {
  secret: string;
  code: string;
  at: Date;
  lastStep: number | null;
}): Promise<number | null> {
  const current = computeTOTPStep(options.at);
  for (const step of [current - 1, current, current + 1]) {
    if (options.lastStep !== null && step <= options.lastStep) continue;
    if (equalInConstantTime(await computeTOTPCode(options.secret, step), options.code)) return step;
  }
  return null;
}

async function importAESKey(keyBase64URL: string): Promise<CryptoKey> {
  return crypto.subtle.importKey('raw', decodeBase64URL(keyBase64URL).slice().buffer, 'AES-GCM', false, ['encrypt', 'decrypt']);
}

export async function encryptText(keyBase64URL: string, plaintext: string): Promise<{ ciphertext: string; nonce: string }> {
  const nonce = crypto.getRandomValues(new Uint8Array(12));
  const key = await importAESKey(keyBase64URL);
  const encrypted = await crypto.subtle.encrypt({ name: 'AES-GCM', iv: nonce }, key, encoder.encode(plaintext));
  return { ciphertext: encodeBase64URL(new Uint8Array(encrypted)), nonce: encodeBase64URL(nonce) };
}

export async function decryptText(keyBase64URL: string, sealed: { ciphertext: string; nonce: string }): Promise<string> {
  const key = await importAESKey(keyBase64URL);
  const decrypted = await crypto.subtle.decrypt(
    { name: 'AES-GCM', iv: decodeBase64URL(sealed.nonce).slice().buffer },
    key,
    decodeBase64URL(sealed.ciphertext).slice().buffer,
  );
  return decoder.decode(decrypted);
}

// A single opaque string: nonce.ciphertext.
export async function sealText(keyBase64URL: string, plaintext: string): Promise<string> {
  const sealed = await encryptText(keyBase64URL, plaintext);
  return `${sealed.nonce}.${sealed.ciphertext}`;
}

export async function openSealedText(keyBase64URL: string, sealedText: string): Promise<string | null> {
  const [nonce, ciphertext] = sealedText.split('.');
  if (nonce === undefined || ciphertext === undefined) return null;
  try {
    return await decryptText(keyBase64URL, { nonce, ciphertext });
  } catch {
    return null;
  }
}
