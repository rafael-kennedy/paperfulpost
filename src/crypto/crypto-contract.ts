// WebCrypto only: runs unchanged in Workers and Node (no library, A8).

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
  return crypto.subtle.importKey('raw', encoder.encode(secret), { name: 'HMAC', hash }, false, ['sign']);
}

export async function computeHMAC(secret: string, message: string): Promise<string> {
  const key = await importHMACKey(secret, 'SHA-256');
  const signature = await crypto.subtle.sign('HMAC', key, encoder.encode(message));
  return encodeBase64URL(new Uint8Array(signature));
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
