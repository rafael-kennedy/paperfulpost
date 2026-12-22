// The DEADLINES KV namespace. A Worker builds its deps for each request,
// but a KV binding object lives as long as its isolate, so keying the
// store on the binding gives each isolate one store and one memo of the
// marker keys put through it.
import { z } from 'zod';
import { createAppError } from '@/errors/app-error';

// Declared here, not imported from events, because events writes deadline
// markers and a type import back would close a dependency loop.
export type MarkerStore = {
  readonly get: (key: string) => Promise<string | null>;
  readonly put: (key: string, value: string) => Promise<void>;
};

export type DeadlineStore = MarkerStore & {
  // Every key that starts with prefix, in key order.
  readonly listKeys: (prefix: string) => Promise<string[]>;
  readonly delete: (key: string) => Promise<void>;
};

type KVMarkerBinding = { get: (key: string) => Promise<string | null>; put: (key: string, value: string) => Promise<void> };

type KVDeadlineBinding = KVMarkerBinding & {
  list: (options: { prefix: string; cursor?: string }) => Promise<unknown>;
  delete: (key: string) => Promise<void>;
};

const markerStores = new WeakMap<object, MarkerStore>();
const deadlineStores = new WeakMap<object, DeadlineStore>();
const writtenKeys = new WeakMap<MarkerStore, Set<string>>();

// KV refuses a second write to one key within a second with a 429; the
// key was just written, so it is reported as the rate limit it is.
function isKVRateLimited(error: unknown): boolean {
  return error instanceof Error && /\b429\b/u.test(error.message);
}

function createKVMarkerStore(binding: KVMarkerBinding): MarkerStore {
  return {
    get: async (key) => binding.get(key),
    put: async (key, value) => {
      try {
        await binding.put(key, value);
      } catch (error) {
        if (isKVRateLimited(error)) throw createAppError('ERR_RATE_LIMITED', error);
        throw error;
      }
    },
  };
}

const listPageSchema = z.object({
  keys: z.array(z.object({ name: z.string() })),
  list_complete: z.boolean(),
  cursor: z.string().optional(),
});

async function listAllKeys(binding: KVDeadlineBinding, prefix: string): Promise<string[]> {
  const names: string[] = [];
  let cursor: string | undefined;
  for (;;) {
    const page = listPageSchema.parse(await binding.list(cursor === undefined ? { prefix } : { prefix, cursor }));
    names.push(...page.keys.map((key) => key.name));
    if (page.list_complete || page.cursor === undefined) return names.sort();
    cursor = page.cursor;
  }
}

function remember<S extends MarkerStore>(stores: WeakMap<object, S>, binding: object, store: S): S {
  stores.set(binding, store);
  writtenKeys.set(store, new Set());
  return store;
}

// The writers' store: the api, auth and staff Workers put markers only.
export function readIsolateMarkerStore(binding: KVMarkerBinding): MarkerStore {
  return markerStores.get(binding) ?? remember(markerStores, binding, createKVMarkerStore(binding));
}

// The deadlines Worker's store, which also lists and deletes markers.
export function readIsolateDeadlineStore(binding: KVDeadlineBinding): DeadlineStore {
  return deadlineStores.get(binding) ?? remember(deadlineStores, binding, {
    ...createKVMarkerStore(binding),
    listKeys: async (prefix) => listAllKeys(binding, prefix),
    delete: async (key) => binding.delete(key),
  });
}

// The keys this isolate has put or seen through store; null for a store
// that keeps no memo (a test's in-memory store).
export function readWrittenMarkerKeys(store: MarkerStore): Set<string> | null {
  return writtenKeys.get(store) ?? null;
}
