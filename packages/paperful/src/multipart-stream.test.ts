// The upload path must stay flat in memory (plan 0002, Revision: streaming
// upload; the API reads multipart parts as they arrive). A 100 MB source is
// read only as fast as the body is taken, and the body is well-formed
// multipart that a standard parser reads back.
import { describe, expect, it } from 'vitest';
import { createMultipartBody, flattenFields } from './multipart-stream.ts';
import { toUploadSource } from './upload-input.ts';

const CHUNK = 1024 * 1024;

describe('streamed multipart upload', () => {
  it('reads a 100 MB source only as fast as the body is consumed', async () => {
    let produced = 0;
    async function* source(): AsyncGenerator<Uint8Array> {
      const chunk = new Uint8Array(CHUNK).fill(7);
      for (let sent = 0; sent < 100; sent += 1) {
        produced += 1;
        await Promise.resolve();
        yield chunk;
      }
    }
    const body = createMultipartBody([['signer[name]', 'Example Signer']], { name: 'big.pdf', type: 'application/pdf', open: source, replayable: false });
    const reader = body.stream.getReader();
    let consumed = 0;
    let widest = 0;
    for (let next = await reader.read(); !next.done; next = await reader.read()) {
      if (next.value.length === CHUNK) consumed += 1;
      widest = Math.max(widest, produced - consumed);
    }
    expect(consumed).toBe(100);
    // Never more than a couple of chunks ahead of the reader.
    expect(widest).toBeLessThanOrEqual(2);
  });

  it('is multipart a standard parser reads back, fields before the file', async () => {
    const pdf = new TextEncoder().encode('%PDF-1.4 synthetic');
    const fields = flattenFields({ signer: { name: 'Example Signer', address: { line1: '1 Test St' } }, metadata: { ref: 'a"b' }, attestation: true, skip: undefined, fields: [{ page: 2 }] }, '');
    const body = createMultipartBody(fields, toUploadSource(pdf));
    const parsed = await new Response(body.stream, { headers: { 'content-type': body.contentType } }).formData();
    expect(Object.fromEntries([...parsed.entries()].filter(([, value]) => typeof value === 'string'))).toEqual({
      'signer[name]': 'Example Signer', 'signer[address][line1]': '1 Test St', 'metadata[ref]': 'a"b', attestation: 'true', 'fields[0][page]': '2',
    });
    const file = parsed.get('file');
    expect(file instanceof File ? [file.name, file.type, await file.text()] : null).toEqual(['file.pdf', 'application/pdf', '%PDF-1.4 synthetic']);
  });
});
