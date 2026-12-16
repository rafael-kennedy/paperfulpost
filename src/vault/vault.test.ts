// Plan 0002 Tests, Data handling ("Objects in R2 and the encrypted columns
// are unreadable without the data key") and the unit 1 vault design: 64 KB
// chunks bound to account, mode, request, index and a final flag; fields
// bound to their name; index HMACs under a per-account key.
import { describe, expect, it } from 'vitest';
import { decodeBase64URL } from '@/crypto/crypto-contract';
import { createVaultApp } from '@/vault/create-vault-app';
import { createVaultClient, type DocumentSealingContext } from '@/vault/vault-contract';
import { DOCUMENT_CHUNK_BYTES } from '@/vault/vault-crypto';
import { importTestVaultKeys, useTestApp } from '@/test-utils/setup-app';

const app = useTestApp();

const encoder = new TextEncoder();

function streamOf(bytes: Uint8Array, pieceSize = 10_000): ReadableStream<Uint8Array> {
  let offset = 0;
  return new ReadableStream({
    pull: (controller) => {
      if (offset >= bytes.length) {
        controller.close();
        return;
      }
      controller.enqueue(bytes.slice(offset, offset + pieceSize));
      offset += pieceSize;
    },
  });
}

async function readAll(stream: ReadableStream<Uint8Array>): Promise<Uint8Array> {
  return new Uint8Array(await new Response(stream).arrayBuffer());
}

// A synthetic document: a marker string repeated, so plaintext in the
// sealed bytes would be easy to find.
function makeDocument(length: number): Uint8Array {
  const marker = encoder.encode('%PDF-1.7 SYNTHETIC-DOCUMENT-MARKER ');
  return Uint8Array.from({ length }, (_value, index) => marker[index % marker.length] ?? 0);
}

// Each context names the request's original upload; tests that need
// another object override document.
async function contextFor(subject: { accountID: string; mode: 'test' | 'live'; subjectID: string }): Promise<DocumentSealingContext> {
  return { ...subject, ...(await app.vault.createDataKey(subject)), document: { kind: 'original', objectID: 'file_one' } };
}

// pieceSize 'whole' sends the bytes as one piece, as an in-process caller
// with the whole file in memory does.
type PieceSize = number | 'whole';

function piecesOf(bytes: Uint8Array, pieceSize: PieceSize): ReadableStream<Uint8Array> {
  return streamOf(bytes, pieceSize === 'whole' ? Math.max(1, bytes.length) : pieceSize);
}

async function seal(context: DocumentSealingContext, document: Uint8Array, pieceSize: PieceSize = 10_000): Promise<Uint8Array> {
  return readAll(await app.vault.sealDocument(context, piecesOf(document, pieceSize)));
}

async function openToBytes(context: DocumentSealingContext, sealed: Uint8Array, pieceSize: PieceSize = 7_777): Promise<Uint8Array | string> {
  try {
    return await readAll(await app.vault.openDocument(context, piecesOf(sealed, pieceSize)));
  } catch (error) {
    return error instanceof Error ? error.message : 'failed';
  }
}

// Sealed layout: a 5-byte header, then records of a 4-byte length and the
// sealed chunk.
function splitRecords(sealed: Uint8Array): { header: Uint8Array; records: Uint8Array[] } {
  const records: Uint8Array[] = [];
  let offset = 5;
  while (offset < sealed.length) {
    const length = new DataView(sealed.buffer, sealed.byteOffset + offset).getUint32(0);
    records.push(sealed.slice(offset, offset + 4 + length));
    offset += 4 + length;
  }
  return { header: sealed.slice(0, 5), records };
}

function join(parts: readonly Uint8Array[]): Uint8Array {
  const total = new Uint8Array(parts.reduce((sum, part) => sum + part.length, 0));
  let offset = 0;
  for (const part of parts) {
    total.set(part, offset);
    offset += part.length;
  }
  return total;
}

// The sealed format written out independently of vault-crypto.ts, so a
// change to the format, which would strand every stored document, fails
// here: the header, then per 64 KB chunk a 4-byte length, a 12-byte IV and
// the AES-GCM ciphertext and tag, with associated data
// ["pfp-document-v1", account, mode, subject, kind, object ID, index, final].
async function unwrapTestDataKey(context: DocumentSealingContext): Promise<CryptoKey> {
  const { documentKEK } = await importTestVaultKeys({ document: 1, account: 2, webhook: 3 });
  const wrapped = decodeBase64URL(context.dataKeyWrapped);
  const raw = await crypto.subtle.decrypt(
    { name: 'AES-GCM', iv: wrapped.slice(0, 12), additionalData: encoder.encode(JSON.stringify(['pfp-data-key-v1', context.accountID, context.mode, context.subjectID])) },
    documentKEK,
    wrapped.slice(12),
  );
  return crypto.subtle.importKey('raw', raw, 'AES-GCM', false, ['encrypt', 'decrypt']);
}

function referenceAAD(context: DocumentSealingContext, index: number, final: boolean): Uint8Array<ArrayBuffer> {
  return encoder.encode(JSON.stringify(['pfp-document-v1', context.accountID, context.mode, context.subjectID, context.document.kind, context.document.objectID, index, final]));
}

async function sealByReference(context: DocumentSealingContext, document: Uint8Array): Promise<Uint8Array> {
  const key = await unwrapTestDataKey(context);
  const count = Math.max(1, Math.ceil(document.length / DOCUMENT_CHUNK_BYTES));
  const parts: Uint8Array[] = [new Uint8Array([0x50, 0x46, 0x50, 0x44, 0x01])];
  for (let index = 0; index < count; index += 1) {
    const iv = crypto.getRandomValues(new Uint8Array(12));
    const plaintext = document.slice(index * DOCUMENT_CHUNK_BYTES, (index + 1) * DOCUMENT_CHUNK_BYTES);
    const ciphertext = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv, additionalData: referenceAAD(context, index, index === count - 1) }, key, plaintext));
    const length = new Uint8Array(4);
    new DataView(length.buffer).setUint32(0, iv.length + ciphertext.length);
    parts.push(length, iv, ciphertext);
  }
  return join(parts);
}

async function openByReference(context: DocumentSealingContext, sealed: Uint8Array): Promise<Uint8Array> {
  const key = await unwrapTestDataKey(context);
  const { header, records } = splitRecords(sealed);
  expect(header).toEqual(new Uint8Array([0x50, 0x46, 0x50, 0x44, 0x01]));
  const chunks = await Promise.all(records.map(async (record, index) => new Uint8Array(await crypto.subtle.decrypt(
    { name: 'AES-GCM', iv: record.slice(4, 16), additionalData: referenceAAD(context, index, index === records.length - 1) },
    key,
    record.slice(16),
  ))));
  return join(chunks);
}

function contains(haystack: Uint8Array, needle: string): boolean {
  return new TextDecoder().decode(haystack).includes(needle);
}

describe('vault', () => {
  it('round-trips documents of every chunk shape and stores no plaintext', async () => {
    const context = await contextFor({ accountID: 'acct_A', mode: 'test', subjectID: 'sr_one' });
    for (const length of [0, 1, DOCUMENT_CHUNK_BYTES - 1, DOCUMENT_CHUNK_BYTES, DOCUMENT_CHUNK_BYTES + 1, 3 * DOCUMENT_CHUNK_BYTES + 12_345]) {
      const document = makeDocument(length);
      // In small pieces, and as one piece that spans many chunks.
      for (const pieceSize of [10_000, 'whole'] as const) {
        const sealed = await seal(context, document, pieceSize);
        expect(contains(sealed, 'SYNTHETIC-DOCUMENT-MARKER')).toBe(false);
        expect(splitRecords(sealed).records).toHaveLength(Math.max(1, Math.ceil(length / DOCUMENT_CHUNK_BYTES)));
        expect(await openToBytes(context, sealed)).toEqual(document);
        expect(await openToBytes(context, sealed, 'whole')).toEqual(document);
      }
    }
  });

  it('keeps the stored format, so documents sealed before a change still open', async () => {
    const context = await contextFor({ accountID: 'acct_A', mode: 'test', subjectID: 'sr_one' });
    for (const length of [0, DOCUMENT_CHUNK_BYTES, 3 * DOCUMENT_CHUNK_BYTES + 12_345]) {
      const document = makeDocument(length);
      expect(await openToBytes(context, await sealByReference(context, document), 'whole')).toEqual(document);
      expect(await openByReference(context, await seal(context, document, 'whole'))).toEqual(document);
    }
  });

  it('refuses to open a document under another account, mode or request, or with another KEK', async () => {
    const context = await contextFor({ accountID: 'acct_A', mode: 'test', subjectID: 'sr_one' });
    const sealed = await seal(context, makeDocument(100_000));
    for (const other of [{ accountID: 'acct_B' }, { mode: 'live' as const }, { subjectID: 'sr_two' }]) {
      expect(await openToBytes({ ...context, ...other }, sealed)).toBe('ERR_VAULT_OPEN_FAILED');
    }
    // Swap a whole record set onto another request's key: the chunks are
    // bound to their request even when the data key is valid.
    const second = await contextFor({ accountID: 'acct_A', mode: 'test', subjectID: 'sr_two' });
    expect(await openToBytes(second, sealed)).toBe('ERR_VAULT_OPEN_FAILED');
    const otherKEK = await importTestVaultKeys({ document: 9, account: 2, webhook: 3 });
    const otherVaultApp = createVaultApp({ resolveKeys: async () => otherKEK });
    const otherVault = createVaultClient(async (request) => otherVaultApp.fetch(request));
    await expect(otherVault.openDocument(context, streamOf(sealed))).rejects.toThrow('ERR_VAULT_OPEN_FAILED');
  });

  it("refuses to open one request's document as another of the same request", async () => {
    const original = await contextFor({ accountID: 'acct_A', mode: 'test', subjectID: 'sr_one' });
    const stamped: DocumentSealingContext = { ...original, document: { kind: 'stamped', objectID: 'stamped/obj_one' } };
    const sealedOriginal = await seal(original, makeDocument(100_000));
    const sealedStamped = await seal(stamped, makeDocument(70_000));
    // Swapped in storage: each opened where the other was expected.
    expect(await openToBytes(stamped, sealedOriginal)).toBe('ERR_VAULT_OPEN_FAILED');
    expect(await openToBytes(original, sealedStamped)).toBe('ERR_VAULT_OPEN_FAILED');
    // Same kind, another object of the request.
    const otherFile: DocumentSealingContext = { ...original, document: { kind: 'original', objectID: 'file_two' } };
    expect(await openToBytes(otherFile, sealedOriginal)).toBe('ERR_VAULT_OPEN_FAILED');
  });

  it('refuses reordered, dropped, truncated or altered chunks', async () => {
    const context = await contextFor({ accountID: 'acct_A', mode: 'test', subjectID: 'sr_one' });
    const sealed = await seal(context, makeDocument(3 * DOCUMENT_CHUNK_BYTES + 10));
    const { header, records } = splitRecords(sealed);
    const [first, second, third, last] = records;
    if (first === undefined || second === undefined || third === undefined || last === undefined) throw new TypeError('expected 4 records');
    const altered = last.slice();
    altered[altered.length - 1] = (altered[altered.length - 1] ?? 0) ^ 1;
    const tampered = {
      reordered: join([header, second, first, third, last]),
      droppedMiddle: join([header, first, third, last]),
      droppedFinal: join([header, first, second, third]),
      cutMidRecord: sealed.slice(0, sealed.length - 100),
      alteredByte: join([header, first, second, third, altered]),
      noRecords: header,
      trailingByte: join([sealed, Uint8Array.of(0)]),
      trailingRecord: join([sealed, last]),
    };
    const opened = await Promise.all(Object.entries(tampered).map(async ([name, bytes]) => `${name}: ${String(await openToBytes(context, bytes))}`));
    expect(opened).toEqual(Object.keys(tampered).map((name) => `${name}: ERR_VAULT_OPEN_FAILED`));
  });

  it('opens correctly when the caller reuses one buffer for every piece', async () => {
    // A caller (or runtime) may hand over views of one buffer it then
    // overwrites. A record held between pieces must not change under it
    // (verify-19 V19-2).
    const context = await contextFor({ accountID: 'acct_A', mode: 'test', subjectID: 'sr_one' });
    const document = makeDocument(2 * DOCUMENT_CHUNK_BYTES + 321);
    const sealed = await seal(context, document);
    const pieceSize = 5_000;
    const shared = new Uint8Array(pieceSize);
    let offset = 0;
    const reused = new ReadableStream<Uint8Array>(
      {
        pull: (controller) => {
          if (offset >= sealed.length) {
            controller.close();
            return;
          }
          const piece = sealed.subarray(offset, offset + pieceSize);
          shared.fill(0xff);
          shared.set(piece);
          controller.enqueue(shared.subarray(0, piece.length));
          offset += pieceSize;
        },
      },
      { highWaterMark: 0 },
    );
    expect(await readAll(await app.vault.openDocument(context, reused))).toEqual(document);
  });

  it('seals fields that open only under their own request and field name', async () => {
    const context = await contextFor({ accountID: 'acct_A', mode: 'test', subjectID: 'sr_one' });
    const fields = { signer_name: "Eilís O'Sullivan-Reyes", metadata: '{"caller_ref":"offer-4411"}' };
    const sealed = await app.vault.sealFields(context, fields);
    expect(Object.values(sealed).some((value) => value.includes('Eil') || value.includes('offer'))).toBe(false);
    expect(await app.vault.openFields(context, sealed)).toEqual(fields);
    const swapped = { signer_name: sealed['metadata'] ?? '' };
    await expect(app.vault.openFields(context, swapped)).rejects.toThrow('ERR_VAULT_OPEN_FAILED');
    const other = await contextFor({ accountID: 'acct_A', mode: 'test', subjectID: 'sr_two' });
    await expect(app.vault.openFields({ ...other, dataKeyWrapped: context.dataKeyWrapped }, sealed)).rejects.toThrow('ERR_VAULT_OPEN_FAILED');
  });

  it('computes index HMACs per account that never collide across labels', async () => {
    const keyA = { accountID: 'acct_A', ...(await app.vault.createAccountIndexKey('acct_A')) };
    const keyB = { accountID: 'acct_B', ...(await app.vault.createAccountIndexKey('acct_B')) };
    const value = 'Ada Lovelace';
    const labels = [['name', value], ['address', value], ['metadata', 'name', value]] as const;
    const hmacsA = await app.vault.computeIndexHMACs(keyA, labels);
    expect(new Set(hmacsA).size).toBe(3);
    expect(await app.vault.computeIndexHMACs(keyA, labels)).toEqual(hmacsA);
    const hmacsB = await app.vault.computeIndexHMACs(keyB, labels);
    expect(hmacsB.filter((hmac) => hmacsA.includes(hmac))).toEqual([]);
    // A wrapped index key is bound to its account.
    await expect(app.vault.computeIndexHMACs({ ...keyA, accountID: 'acct_B' }, labels)).rejects.toThrow('ERR_VAULT_OPEN_FAILED');
  });
});
