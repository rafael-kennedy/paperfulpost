// All document and field crypto. Runs only inside the vault Worker, which alone holds the KEKs, so
// no data key, index key or webhook secret leaves it unwrapped.
import { decodeBase64URL, encodeBase64, encodeBase64URL, generateTOTPSecret, signStandardWebhook, verifyTOTPCode } from '@/crypto/crypto-contract';
import { createAppError } from '@/errors/app-error';
import type { DocumentSealingContext, IndexLabel, SealingSubject, TOTPCheck, VaultContext, VaultSubject } from '@/vault/vault-contract';
import { concatBytes } from '@/bytes/bytes-contract';
import type { Mode } from '@/accounts/accounts-shared';
import type { ReceiptSigningKey } from '@/vault/sign-receipt';

// WebCrypto AES-GCM does not stream, so documents are sealed in 64 KB
// chunks, each with its index and a final flag in the associated data:
// chunks cannot be reordered, dropped or truncated, and the vault holds one
// chunk of a document at a time.
// The associated data also names the document's kind and object ID, so two
// documents of one request cannot be swapped.
export const DOCUMENT_CHUNK_BYTES = 64 * 1024;
const TAG_BYTES = 16;
const IV_BYTES = 12;
const LENGTH_BYTES = 4;
const DOCUMENT_HEADER = new Uint8Array([0x50, 0x46, 0x50, 0x44, 0x01]);
const FIELD_PREFIX = 'v1.';

export type VaultKeys = {
  readonly documentKEK: CryptoKey;
  readonly accountKeyKEK: CryptoKey;
  readonly webhookSecretKEK: CryptoKey;
  readonly accountSecretKEK: CryptoKey;
  // Each mode's receipt signing key; null refuses that mode's receipts.
  readonly receiptKeys: Readonly<Record<Mode, ReceiptSigningKey | null>>;
};

const encoder = new TextEncoder();
const decoder = new TextDecoder();

// Associated data is a JSON array, so no two fields can run together.
function associatedData(parts: readonly (string | number | boolean)[]): Uint8Array<ArrayBuffer> {
  return encoder.encode(JSON.stringify(parts));
}

function asBuffer(bytes: Uint8Array): Uint8Array<ArrayBuffer> {
  return new Uint8Array(bytes);
}

export async function importAESKey(keyBase64URL: string): Promise<CryptoKey> {
  const raw = decodeBase64URL(keyBase64URL);
  if (raw.length !== 32) throw createAppError('ERR_CONFIG_INVALID');
  return crypto.subtle.importKey('raw', asBuffer(raw), 'AES-GCM', false, ['encrypt', 'decrypt']);
}

async function encryptBytes(key: CryptoKey, plaintext: Uint8Array, aad: Uint8Array<ArrayBuffer>): Promise<Uint8Array> {
  const iv = crypto.getRandomValues(new Uint8Array(IV_BYTES));
  const ciphertext = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv, additionalData: aad }, key, asBuffer(plaintext)));
  const sealed = new Uint8Array(IV_BYTES + ciphertext.length);
  sealed.set(iv);
  sealed.set(ciphertext, IV_BYTES);
  return sealed;
}

async function decryptBytes(key: CryptoKey, sealed: Uint8Array, aad: Uint8Array<ArrayBuffer>): Promise<Uint8Array> {
  if (sealed.length < IV_BYTES + TAG_BYTES) throw createAppError('ERR_VAULT_OPEN_FAILED');
  try {
    const plaintext = await crypto.subtle.decrypt(
      { name: 'AES-GCM', iv: asBuffer(sealed.subarray(0, IV_BYTES)), additionalData: aad },
      key,
      asBuffer(sealed.subarray(IV_BYTES)),
    );
    return new Uint8Array(plaintext);
  } catch (error) {
    throw createAppError('ERR_VAULT_OPEN_FAILED', error);
  }
}

function subjectParts(subject: VaultSubject): string[] {
  return [subject.accountID, subject.mode, subject.subjectID];
}

// The version names the KEK generation. Only version 1 exists until a rotation adds DOCUMENT_KEK_V2.
function requireKeyVersion(version: number): void {
  if (version !== 1) throw createAppError('ERR_VAULT_OPEN_FAILED');
}

async function unwrapAESKey(kek: CryptoKey, wrapped: string, aad: Uint8Array<ArrayBuffer>): Promise<CryptoKey> {
  const raw = await decryptBytes(kek, decodeBase64URL(wrapped), aad);
  return crypto.subtle.importKey('raw', asBuffer(raw), 'AES-GCM', false, ['encrypt', 'decrypt']);
}

// A random data key for one request (or one file not yet attached to a
// request), wrapped by DOCUMENT_KEK and bound to its account, mode and
// subject, so a wrapped key copied to another row cannot be unwrapped.
export async function createDataKey(keys: VaultKeys, subject: VaultSubject): Promise<{ dataKeyWrapped: string; keyVersion: number }> {
  const raw = crypto.getRandomValues(new Uint8Array(32));
  const wrapped = await encryptBytes(keys.documentKEK, raw, associatedData(['pfp-data-key-v1', ...subjectParts(subject)]));
  return { dataKeyWrapped: encodeBase64URL(wrapped), keyVersion: 1 };
}

async function unwrapDataKey(keys: VaultKeys, context: VaultContext): Promise<CryptoKey> {
  requireKeyVersion(context.keyVersion);
  return unwrapAESKey(keys.documentKEK, context.dataKeyWrapped, associatedData(['pfp-data-key-v1', ...subjectParts(context)]));
}

function chunkAAD(context: DocumentSealingContext, index: number, final: boolean): Uint8Array<ArrayBuffer> {
  return associatedData(['pfp-document-v1', ...subjectParts(context), context.document.kind, context.document.objectID, index, final]);
}

async function sealRecord(key: CryptoKey, plaintext: Uint8Array, aad: Uint8Array<ArrayBuffer>): Promise<Uint8Array> {
  const sealed = await encryptBytes(key, plaintext, aad);
  const record = new Uint8Array(LENGTH_BYTES + sealed.length);
  new DataView(record.buffer).setUint32(0, sealed.length);
  record.set(sealed, LENGTH_BYTES);
  return record;
}

// Plaintext in, sealed records out. A chunk is sealed only once more bytes
// are known to follow it, so the last one carries the final flag; an empty
// document is one empty final chunk. Input is copied once into a fixed
// chunk buffer, so one large piece costs time linear in its size.
export async function createSealTransform(keys: VaultKeys, context: DocumentSealingContext): Promise<TransformStream<Uint8Array, Uint8Array>> {
  const key = await unwrapDataKey(keys, context);
  const pending = new Uint8Array(DOCUMENT_CHUNK_BYTES);
  let filled = 0;
  let index = 0;
  return new TransformStream<Uint8Array, Uint8Array>({
    start: (controller) => {
      controller.enqueue(DOCUMENT_HEADER.slice());
    },
    transform: async (chunk, controller) => {
      for (let offset = 0; offset < chunk.length;) {
        if (filled === DOCUMENT_CHUNK_BYTES) {
          controller.enqueue(await sealRecord(key, pending, chunkAAD(context, index, false)));
          index += 1;
          filled = 0;
        }
        const taken = Math.min(DOCUMENT_CHUNK_BYTES - filled, chunk.length - offset);
        pending.set(chunk.subarray(offset, offset + taken), filled);
        filled += taken;
        offset += taken;
      }
    },
    flush: async (controller) => {
      controller.enqueue(await sealRecord(key, pending.subarray(0, filled), chunkAAD(context, index, true)));
    },
  });
}

type RecordReader = { readonly push: (chunk: Uint8Array) => void; readonly next: () => Uint8Array | null; readonly leftover: () => number };

// Splits the sealed stream into its header-checked, length-prefixed records.
// Records are read in place from a read position; a push copies only the
// unread bytes, at most one partial record, and the new piece, so one
// large piece costs time linear in its size. The copy also means a held
// record never shares memory with a piece the caller may reuse.
function createRecordReader(): RecordReader {
  let buffer: Uint8Array = new Uint8Array(0);
  let position = 0;
  let headerChecked = false;
  const unread = (): number => buffer.length - position;
  const checkHeader = (): boolean => {
    if (headerChecked) return true;
    if (unread() < DOCUMENT_HEADER.length) return false;
    if (!DOCUMENT_HEADER.every((byte, offset) => buffer[position + offset] === byte)) throw createAppError('ERR_VAULT_OPEN_FAILED');
    position += DOCUMENT_HEADER.length;
    headerChecked = true;
    return true;
  };
  return {
    push: (chunk) => {
      buffer = concatBytes([buffer.subarray(position), chunk]);
      position = 0;
    },
    next: () => {
      if (!checkHeader() || unread() < LENGTH_BYTES) return null;
      const length = new DataView(buffer.buffer, buffer.byteOffset + position).getUint32(0);
      if (length > IV_BYTES + DOCUMENT_CHUNK_BYTES + TAG_BYTES) throw createAppError('ERR_VAULT_OPEN_FAILED');
      if (unread() < LENGTH_BYTES + length) return null;
      const record = buffer.subarray(position + LENGTH_BYTES, position + LENGTH_BYTES + length);
      position += LENGTH_BYTES + length;
      return record;
    },
    leftover: () => (headerChecked ? unread() : unread() + 1),
  };
}

// Sealed records in, plaintext out. A record is opened as not final once
// another record follows it, and the last one must open as final, so a
// stream cut at a chunk boundary fails instead of returning a short file.
export async function createOpenTransform(keys: VaultKeys, context: DocumentSealingContext): Promise<TransformStream<Uint8Array, Uint8Array>> {
  const key = await unwrapDataKey(keys, context);
  const reader = createRecordReader();
  let held: Uint8Array | null = null;
  let index = 0;
  const openHeld = async (record: Uint8Array, final: boolean): Promise<Uint8Array> => {
    const plaintext = await decryptBytes(key, record, chunkAAD(context, index, final));
    index += 1;
    return plaintext;
  };
  return new TransformStream<Uint8Array, Uint8Array>({
    transform: async (chunk, controller) => {
      reader.push(chunk);
      for (let record = reader.next(); record !== null; record = reader.next()) {
        if (held !== null) controller.enqueue(await openHeld(held, false));
        held = record;
      }
    },
    flush: async (controller) => {
      if (held === null || reader.leftover() !== 0) throw createAppError('ERR_VAULT_OPEN_FAILED');
      controller.enqueue(await openHeld(held, true));
    },
  });
}

// Small fields (signer name and address, metadata and its stored copies),
// each bound to its field name as well, so two fields cannot be swapped.
export async function sealFields(
  keys: VaultKeys,
  context: VaultContext,
  fields: Readonly<Record<string, string>>,
): Promise<Record<string, string>> {
  const key = await unwrapDataKey(keys, context);
  const sealed: Record<string, string> = {};
  for (const [name, value] of Object.entries(fields)) {
    const bytes = await encryptBytes(key, encoder.encode(value), associatedData(['pfp-field-v1', ...subjectParts(context), name]));
    sealed[name] = FIELD_PREFIX + encodeBase64URL(bytes);
  }
  return sealed;
}

export async function openFields(
  keys: VaultKeys,
  context: VaultContext,
  sealed: Readonly<Record<string, string>>,
): Promise<Record<string, string>> {
  const key = await unwrapDataKey(keys, context);
  const fields: Record<string, string> = {};
  for (const [name, value] of Object.entries(sealed)) {
    if (!value.startsWith(FIELD_PREFIX)) throw createAppError('ERR_VAULT_OPEN_FAILED');
    const bytes = decodeBase64URL(value.slice(FIELD_PREFIX.length));
    fields[name] = decoder.decode(await decryptBytes(key, bytes, associatedData(['pfp-field-v1', ...subjectParts(context), name])));
  }
  return fields;
}

// The per-account key behind metadata_index, name_hmac and address_hmac,
// wrapped by ACCOUNT_KEY_KEK and bound to its account.
export async function createAccountIndexKey(keys: VaultKeys, accountID: string): Promise<{ indexKeyWrapped: string; keyVersion: number }> {
  const raw = crypto.getRandomValues(new Uint8Array(32));
  const wrapped = await encryptBytes(keys.accountKeyKEK, raw, associatedData(['pfp-index-key-v1', accountID]));
  return { indexKeyWrapped: encodeBase64URL(wrapped), keyVersion: 1 };
}

// HMAC(account index key, JSON.stringify(label)): the label's first element
// says which use it is, so a metadata value, a name and an address that are
// the same string never share an HMAC.
export async function computeIndexHMACs(
  keys: VaultKeys,
  account: { readonly accountID: string; readonly indexKeyWrapped: string; readonly keyVersion: number },
  labels: readonly IndexLabel[],
): Promise<string[]> {
  requireKeyVersion(account.keyVersion);
  const raw = await decryptBytes(keys.accountKeyKEK, decodeBase64URL(account.indexKeyWrapped), associatedData(['pfp-index-key-v1', account.accountID]));
  const key = await crypto.subtle.importKey('raw', asBuffer(raw), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  const hmacs: string[] = [];
  for (const label of labels) {
    hmacs.push(encodeBase64URL(new Uint8Array(await crypto.subtle.sign('HMAC', key, encoder.encode(JSON.stringify(label))))));
  }
  return hmacs;
}

// A Standard Webhooks secret, shown once to the account and stored only
// wrapped by WEBHOOK_SECRET_KEK, bound to its endpoint; signWebhook below
// signs with it inside the vault.
export async function issueWebhookSecret(
  keys: VaultKeys,
  endpoint: SealingSubject,
): Promise<{ secret: string; secretWrapped: string; keyVersion: number }> {
  const raw = crypto.getRandomValues(new Uint8Array(32));
  const secret = `whsec_${encodeBase64(raw)}`;
  const wrapped = await encryptBytes(keys.webhookSecretKEK, encoder.encode(secret), associatedData(['pfp-webhook-secret-v1', ...subjectParts(endpoint)]));
  return { secret, secretWrapped: encodeBase64URL(wrapped), keyVersion: 1 };
}

// Signs one webhook delivery with its endpoint's secret, so the secret is
// unwrapped only here and never leaves the vault.
export async function signWebhook(
  keys: VaultKeys,
  request: { readonly endpoint: SealingSubject; readonly secretWrapped: string; readonly keyVersion: number; readonly message: { readonly id: string; readonly timestamp: number; readonly body: string } },
): Promise<string> {
  requireKeyVersion(request.keyVersion);
  const raw = await decryptBytes(keys.webhookSecretKEK, decodeBase64URL(request.secretWrapped), associatedData(['pfp-webhook-secret-v1', ...subjectParts(request.endpoint)]));
  const { id, timestamp, body } = request.message;
  return signStandardWebhook(decoder.decode(raw), { id, timestamp, body: encoder.encode(body) });
}

// An account user's TOTP secret, wrapped by ACCOUNT_SECRET_KEK and bound
// to the user. The secret leaves the vault once, at enrollment, for the
// authenticator app; every code is checked here.
export async function issueTOTPSecret(keys: VaultKeys, userID: string): Promise<{ secret: string; secretSealed: string; keyVersion: number }> {
  const secret = generateTOTPSecret();
  const sealed = await encryptBytes(keys.accountSecretKEK, encoder.encode(secret), associatedData(['pfp-totp-secret-v1', userID]));
  return { secret, secretSealed: encodeBase64URL(sealed), keyVersion: 1 };
}

// The step the code matched, or null; a step at or before lastStep never
// matches, so a code is used once.
export async function verifyTOTP(keys: VaultKeys, check: TOTPCheck): Promise<number | null> {
  requireKeyVersion(check.keyVersion);
  const raw = await decryptBytes(keys.accountSecretKEK, decodeBase64URL(check.secretSealed), associatedData(['pfp-totp-secret-v1', check.userID]));
  return verifyTOTPCode({ secret: decoder.decode(raw), code: check.code, at: new Date(check.at), lastStep: check.lastStep });
}
