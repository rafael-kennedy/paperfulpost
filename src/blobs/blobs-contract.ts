export type StoredBlob = { readonly bytes: Uint8Array; readonly contentType: string };

export type BlobStore = {
  readonly put: (key: string, bytes: Uint8Array, contentType: string) => Promise<void>;
  readonly get: (key: string) => Promise<StoredBlob | null>;
  readonly remove: (key: string) => Promise<void>;
  readonly listKeys: (prefix: string) => Promise<readonly string[]>;
};

export function createMemoryBlobStore(): BlobStore & { readonly objects: Map<string, StoredBlob> } {
  const objects = new Map<string, StoredBlob>();
  return {
    objects,
    put: async (key, bytes, contentType) => {
      objects.set(key, { bytes: bytes.slice(), contentType });
    },
    get: async (key) => objects.get(key) ?? null,
    remove: async (key) => {
      objects.delete(key);
    },
    listKeys: async (prefix) => [...objects.keys()].filter((key) => key.startsWith(prefix)).sort(),
  };
}

type R2Like = {
  put: (key: string, value: Uint8Array, options: { httpMetadata: { contentType: string } }) => Promise<unknown>;
  get: (key: string) => Promise<{ arrayBuffer: () => Promise<ArrayBuffer>; httpMetadata?: { contentType?: string } } | null>;
  delete: (key: string) => Promise<void>;
  list: (options: { prefix: string; cursor?: string }) => Promise<{ objects: { key: string }[]; truncated: boolean; cursor?: string }>;
};

export function createR2BlobStore(bucket: R2Like): BlobStore {
  return {
    put: async (key, bytes, contentType) => {
      await bucket.put(key, bytes, { httpMetadata: { contentType } });
    },
    get: async (key) => {
      const object = await bucket.get(key);
      if (object === null) return null;
      return { bytes: new Uint8Array(await object.arrayBuffer()), contentType: object.httpMetadata?.contentType ?? 'application/octet-stream' };
    },
    remove: async (key) => bucket.delete(key),
    listKeys: async (prefix) => {
      const keys: string[] = [];
      let cursor: string | undefined;
      for (;;) {
        const page = await bucket.list(cursor === undefined ? { prefix } : { prefix, cursor });
        keys.push(...page.objects.map((object) => object.key));
        if (!page.truncated || page.cursor === undefined) return keys;
        cursor = page.cursor;
      }
    },
  };
}
