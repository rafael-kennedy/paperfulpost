// Deterministic random text for generators (generators.md: seeded, no
// Math.random). Opaque values stand in for HMACs and ciphertexts in rows a
// test only needs to exist; scenarios that need real ones use the vault.
import type { Rng } from '@/seed/create-rng';

const BASE62 = '0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz';
const BASE64URL = `${BASE62}-_`;

function generateFromAlphabet(rng: Rng, alphabet: string, length: number): string {
  return Array.from({ length }, () => alphabet[rng.integer(0, alphabet.length - 1)] ?? '0').join('');
}

// Public IDs: a typed prefix and 14 base62 characters (sr_, file_, evt_, we_).
export function generateTypedID(rng: Rng, prefix: string): string {
  return `${prefix}_${generateFromAlphabet(rng, BASE62, 14)}`;
}

// A base64url string the length of a 32-byte HMAC or a sealed value.
export function generateOpaqueText(rng: Rng, length = 43): string {
  return generateFromAlphabet(rng, BASE64URL, length);
}

export function generateHex(rng: Rng, length: number): string {
  return generateFromAlphabet(rng, '0123456789abcdef', length);
}
