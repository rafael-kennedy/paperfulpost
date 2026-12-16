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
