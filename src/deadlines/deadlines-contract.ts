// Deadline markers in the DEADLINES KV namespace: a key due:YYYY-MM-DDTHH
// tells the deadlines Worker's hourly pass that some row is due by that
// hour, so an idle pass opens no database connection
// (src/deadlines/read-deadline-marker-key.ts names the keys).
// Writers put the marker before their transaction commits: a failed put
// aborts the work, so a deadline never exists without its marker. A
// marker without a commit costs one empty pass.
import { AppError, createAppError } from '@/errors/app-error';
import { readIsolateMarkerStore, readWrittenMarkerKeys, type MarkerStore } from '@/deadlines/deadline-store';
import { readDeadlineMarkerKey, readHourStart, readMarkerKeyForHour, readNextImbMarkerKey, type Deadline } from '@/deadlines/read-deadline-marker-key';

// A Worker's DEADLINES binding as a marker store that remembers, for its
// isolate, the keys already put.
export function readDeadlineMarkerStore(binding: Parameters<typeof readIsolateMarkerStore>[0]): MarkerStore {
  return readIsolateMarkerStore(binding);
}

function isRateLimited(error: unknown): boolean {
  return error instanceof AppError && error.code === 'ERR_RATE_LIMITED';
}

// Reads first and puts only when absent, at most once per key per
// isolate. A put refused as rate limited (the same key written within the
// second, by a parallel writer) counts as written. A remembered key is
// skipped only while its hour is ahead: the pass deletes a marker once its
// hour has gone, and the key could be wanted again only for a deadline
// already past.
export async function putDeadlineMarker(store: MarkerStore, deadline: Deadline, now: Date): Promise<void> {
  await putMarkerKey(store, readDeadlineMarkerKey(deadline, now), now);
}

// Wakes the next nightly IV-MTR pull.
export async function putImbPullMarker(store: MarkerStore, now: Date): Promise<void> {
  await putMarkerKey(store, readNextImbMarkerKey(now), now);
}

async function putMarkerKey(store: MarkerStore, key: string, now: Date): Promise<void> {
  const written = readWrittenMarkerKeys(store);
  if (written?.has(key) === true && key > readMarkerKeyForHour(readHourStart(now))) return;
  try {
    if ((await store.get(key)) === null) await store.put(key, now.toISOString());
  } catch (error) {
    if (!isRateLimited(error)) throw createAppError('ERR_INTERNAL', error);
  }
  written?.add(key);
}
