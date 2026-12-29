// Receipt signing keys as published at /.well-known/: Ed25519 public keys
// as JWKs, one set per mode. A key's ID names its mode, so a test key can
// never be mistaken for a live one, and the live set refuses any key whose
// ID or public half is also in the test set.
import { z } from 'zod';
import type { Mode } from '@/accounts/accounts-shared';

export const RECEIPT_KEY_SET_PATHS = {
  live: '/.well-known/paperfulpost-keys.json',
  test: '/.well-known/paperfulpost-test-keys.json',
} as const satisfies Record<Mode, string>;

// The JWS header's typ: names what the payload is, so a receipt cannot be
// passed off as another signed object of ours.
export const RECEIPT_JWS_TYPES = { receipt: 'pfp-receipt+jws', addendum: 'pfp-receipt-addendum+jws' } as const;

const base64URL = z.string().regex(/^[A-Za-z0-9_-]+$/u);

const receiptPublicKeySchema = z.object({
  kty: z.literal('OKP'), crv: z.literal('Ed25519'), alg: z.literal('EdDSA'), use: z.literal('sig'), kid: z.string().min(1).max(128), x: base64URL,
});
export type ReceiptPublicKey = z.infer<typeof receiptPublicKeySchema>;

// A private key as the RECEIPT_KEY_LIVE and RECEIPT_KEY_TEST secrets hold
// it: the JWK WebCrypto exports, x and d.
export const receiptPrivateKeySchema = z.object({ kty: z.literal('OKP'), crv: z.literal('Ed25519'), x: base64URL, d: base64URL });

export const receiptKeySetsSchema = z.object({ live: z.array(receiptPublicKeySchema), test: z.array(receiptPublicKeySchema) }).refine(
  (sets) => sets.live.every((key) => key.kid.startsWith('live_') && !sets.test.some((other) => other.kid === key.kid || other.x === key.x))
    && sets.test.every((key) => key.kid.startsWith('test_')),
  { error: 'live keys must be live_ keys absent from the test set; test keys must be test_ keys' },
);
export type ReceiptKeySets = z.infer<typeof receiptKeySetsSchema>;

function encodeBase64URLBytes(bytes: Uint8Array): string {
  let binary = '';
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary).replace(/\+/gu, '-').replace(/\//gu, '_').replace(/=+$/u, '');
}

// The mode, then the key's RFC 7638 thumbprint.
export async function computeReceiptKeyID(mode: Mode, x: string): Promise<string> {
  const thumbprintInput = new TextEncoder().encode(`{"crv":"Ed25519","kty":"OKP","x":"${x}"}`);
  return `${mode}_${encodeBase64URLBytes(new Uint8Array(await crypto.subtle.digest('SHA-256', thumbprintInput)))}`;
}

export async function toReceiptPublicKey(mode: Mode, x: string): Promise<ReceiptPublicKey> {
  return { kty: 'OKP', crv: 'Ed25519', alg: 'EdDSA', use: 'sig', kid: await computeReceiptKeyID(mode, x), x };
}

const reviewViewSchema = z.object({ answer: z.string(), blank_fields: z.array(z.number()) });

// The custody timeline as the dashboard reads it.
export const custodyTimelineViewSchema = z.object({
  events: z.array(z.object({
    seq: z.number(), type: z.string(), created: z.string(), actor: z.enum(['account', 'staff', 'carrier', 'system']), role: z.string().nullable(),
    corrects_seq: z.number().nullable(),
    correction: z.object({ value: reviewViewSchema, previous: reviewViewSchema }).nullable(),
    hash: z.string().nullable(),
  })),
  receipt: z.string().nullable(),
  receipt_addenda: z.array(z.string()),
});
export type CustodyTimelineView = z.infer<typeof custodyTimelineViewSchema>;
