// Receipts and addenda as compact JWS (EdDSA over Ed25519, RFC 8037),
// signed only here. The key is chosen by the mode the caller names, and
// the payload's own livemode must agree with it, so a test payload can
// never come back signed by the live key, nor a live one by the test key.
import { encodeBase64URL } from '@/crypto/crypto-contract';
import { createAppError } from '@/errors/app-error';
import type { Mode } from '@/accounts/accounts-shared';
import { computeReceiptKeyID, RECEIPT_JWS_TYPES } from '@/receipts/receipts-shared';
import type { ReceiptSignRequest } from '@/vault/vault-contract';

export type ReceiptSigningKey = { readonly kid: string; readonly privateKey: CryptoKey };

export async function importReceiptSigningKey(mode: Mode, jwk: { readonly x: string; readonly d: string }): Promise<ReceiptSigningKey> {
  const privateKey = await crypto.subtle.importKey('jwk', { kty: 'OKP', crv: 'Ed25519', x: jwk.x, d: jwk.d }, { name: 'Ed25519' }, false, ['sign']);
  return { kid: await computeReceiptKeyID(mode, jwk.x), privateKey };
}

const encoder = new TextEncoder();

export async function signReceipt(keys: Readonly<Record<Mode, ReceiptSigningKey | null>>, request: ReceiptSignRequest): Promise<string> {
  const { mode, kind, payload } = request;
  if (payload['livemode'] !== (mode === 'live')) throw createAppError('ERR_RECEIPT_MODE_MISMATCH');
  const key = keys[mode];
  if (key === null) throw createAppError('ERR_CONFIG_INVALID');
  const header = { alg: 'EdDSA', kid: key.kid, typ: RECEIPT_JWS_TYPES[kind] };
  const signingInput = `${encodeBase64URL(encoder.encode(JSON.stringify(header)))}.${encodeBase64URL(encoder.encode(JSON.stringify(payload)))}`;
  const signature = new Uint8Array(await crypto.subtle.sign({ name: 'Ed25519' }, key.privateKey, encoder.encode(signingInput)));
  return `${signingInput}.${encodeBase64URL(signature)}`;
}
