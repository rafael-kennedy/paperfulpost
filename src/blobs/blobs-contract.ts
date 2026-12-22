export type StoredBlob = { readonly bytes: Uint8Array; readonly contentType: string };

export type BlobStore = {
  readonly put: (key: string, bytes: Uint8Array, contentType: string) => Promise<void>;
  // A stream of unknown length: held at most one part at a time.
  readonly putStream: (key: string, stream: ReadableStream<Uint8Array>, contentType: string) => Promise<void>;
  readonly get: (key: string) => Promise<StoredBlob | null>;
  readonly getStream: (key: string) => Promise<ReadableStream<Uint8Array> | null>;
  readonly remove: (key: string) => Promise<void>;
};

export function createMemoryBlobStore(): BlobStore & { readonly objects: Map<string, StoredBlob> } {
  const objects = new Map<string, StoredBlob>();
  return {
    objects,
    put: async (key, bytes, contentType) => {
      objects.set(key, { bytes: bytes.slice(), contentType });
    },
    putStream: async (key, stream, contentType) => {
      objects.set(key, { bytes: new Uint8Array(await new Response(stream).arrayBuffer()), contentType });
    },
    get: async (key) => objects.get(key) ?? null,
    getStream: async (key) => {
      const stored = objects.get(key);
      return stored === undefined ? null : new Response(stored.bytes.slice()).body;
    },
    remove: async (key) => {
      objects.delete(key);
    },
  };
}

type R2Upload = {
  uploadPart: (partNumber: number, value: Uint8Array) => Promise<{ partNumber: number; etag: string }>;
  complete: (parts: { partNumber: number; etag: string }[]) => Promise<unknown>;
  abort: () => Promise<void>;
};

type R2Like = {
  put: (key: string, value: Uint8Array, options: { httpMetadata: { contentType: string } }) => Promise<unknown>;
  get: (key: string) => Promise<{ arrayBuffer: () => Promise<ArrayBuffer>; body: ReadableStream<Uint8Array>; httpMetadata?: { contentType?: string } } | null>;
  createMultipartUpload: (key: string, options: { httpMetadata: { contentType: string } }) => Promise<R2Upload>;
  delete: (key: string) => Promise<void>;
};

// R2 multipart parts must all be one size but the last, and at least 5
// MiB (R2's minimum, which is also the most an account export may hold in
// one part); a stream that ends within one part is a plain put.
const R2_PART_BYTES = 5 * 1024 * 1024;

type PartFiller = {
  readonly reader: ReadableStreamDefaultReader<Uint8Array>;
  readonly partBytes: number;
  pending: Uint8Array | null;
  done: boolean;
};

// The next part: exactly partBytes, or less only at the end.
async function readPart(filler: PartFiller): Promise<Uint8Array> {
  const part = new Uint8Array(filler.partBytes);
  let size = 0;
  while (size < filler.partBytes) {
    let chunk = filler.pending;
    filler.pending = null;
    if (chunk === null) {
      const next = await filler.reader.read();
      if (next.done) {
        filler.done = true;
        break;
      }
      chunk = next.value;
    }
    const taken = Math.min(chunk.length, filler.partBytes - size);
    part.set(chunk.subarray(0, taken), size);
    size += taken;
    if (taken < chunk.length) filler.pending = chunk.subarray(taken);
  }
  return part.subarray(0, size);
}

async function putMultipart(bucket: R2Like, key: string, upload: { readonly first: Uint8Array; readonly filler: PartFiller; readonly contentType: string }): Promise<void> {
  const multipart = await bucket.createMultipartUpload(key, { httpMetadata: { contentType: upload.contentType } });
  try {
    const parts = [await multipart.uploadPart(1, upload.first)];
    while (!upload.filler.done || upload.filler.pending !== null) {
      const part = await readPart(upload.filler);
      if (part.length === 0) break;
      parts.push(await multipart.uploadPart(parts.length + 1, part));
    }
    await multipart.complete(parts);
  } catch (error) {
    await multipart.abort().catch(() => undefined);
    throw error;
  }
}

// partBytes is R2's minimum in every Worker; a test of the part logic
// passes a smaller size to a fake bucket.
export function createR2BlobStore(bucket: R2Like, partBytes: number = R2_PART_BYTES): BlobStore {
  return {
    put: async (key, bytes, contentType) => {
      await bucket.put(key, bytes, { httpMetadata: { contentType } });
    },
    putStream: async (key, stream, contentType) => {
      const filler: PartFiller = { reader: stream.getReader(), partBytes, pending: null, done: false };
      const first = await readPart(filler);
      if (filler.done && filler.pending === null) {
        await bucket.put(key, first, { httpMetadata: { contentType } });
        return;
      }
      await putMultipart(bucket, key, { first, filler, contentType });
    },
    getStream: async (key) => (await bucket.get(key))?.body ?? null,
    get: async (key) => {
      const object = await bucket.get(key);
      if (object === null) return null;
      return { bytes: new Uint8Array(await object.arrayBuffer()), contentType: object.httpMetadata?.contentType ?? 'application/octet-stream' };
    },
    remove: async (key) => bucket.delete(key),
  };
}
