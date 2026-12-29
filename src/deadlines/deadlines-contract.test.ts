// Breakage alarms for the marker writer: keys that name the end of their
// due period (a marker that wakes before its rows are due strands them),
// the next-hour floor that keeps a pass from deleting a marker whose
// commit it never saw, and the KV store's 429 handling and per-isolate
// memo, without which a burst of writers fails or reads KV per write.
import { describe, expect, it } from 'vitest';
import { DAY, HOUR } from '@/clock/clock-contract';
import { putDeadlineMarker, readDeadlineMarkerStore } from '@/deadlines/deadlines-contract';
import { readDeadlineMarkerKey } from '@/deadlines/read-deadline-marker-key';

const at = (iso: string): Date => new Date(iso);

describe('deadline marker keys', () => {
  it('names the midnight after the due day for a daily marker', () => {
    const written = at('2026-03-02T15:00:00Z');
    expect(readDeadlineMarkerKey({ dueAt: new Date(written.getTime() + 7 * DAY), granularity: 'day' }, written)).toBe('due:2026-03-10T00');
    expect(readDeadlineMarkerKey({ dueAt: at('2026-03-09T00:00:00Z'), granularity: 'day' }, written)).toBe('due:2026-03-10T00');
  });

  it('rounds an hourly deadline up to the hour, and never names an hour before the next one', () => {
    const now = at('2026-03-02T15:20:00Z');
    expect(readDeadlineMarkerKey({ dueAt: at('2026-03-09T10:00:00Z'), granularity: 'hour' }, now)).toBe('due:2026-03-09T10');
    expect(readDeadlineMarkerKey({ dueAt: at('2026-03-09T10:00:01Z'), granularity: 'hour' }, now)).toBe('due:2026-03-09T11');
    expect(readDeadlineMarkerKey({ dueAt: now, granularity: 'hour' }, now)).toBe('due:2026-03-02T16');
    expect(readDeadlineMarkerKey({ dueAt: new Date(now.getTime() - 3 * DAY), granularity: 'hour' }, now)).toBe('due:2026-03-02T16');
  });
});

// A KV binding as Workers KV behaves within one second: a second write to
// one key fails with a 429.
function createFakeKV() {
  const values = new Map<string, string>();
  const lastWrite = new Set<string>();
  const counts = { reads: 0, writes: 0 };
  let failing = false;
  return {
    values,
    counts,
    fail: () => {
      failing = true;
    },
    get: async (key: string) => {
      counts.reads += 1;
      return values.get(key) ?? null;
    },
    put: async (key: string, value: string) => {
      if (failing) throw new TypeError('KV PUT failed: 500 Internal Server Error');
      if (lastWrite.has(key)) throw new TypeError('KV PUT failed: 429 Too Many Requests');
      lastWrite.add(key);
      counts.writes += 1;
      values.set(key, value);
    },
  };
}

describe('putDeadlineMarker on KV', () => {
  const now = at('2026-03-02T15:20:00Z');
  const deadline = { dueAt: new Date(now.getTime() + 60 * DAY), granularity: 'hour' as const };

  it('lets 20 parallel writers of one marker all succeed, leaving one key, and puts nothing again from the same isolate', async () => {
    const kv = createFakeKV();
    const store = readDeadlineMarkerStore(kv);
    await Promise.all(Array.from({ length: 20 }, async () => putDeadlineMarker(store, deadline, now)));
    expect([...kv.values.keys()]).toEqual(['due:2026-05-01T16']);
    expect(kv.counts.writes).toBe(1);
    // The isolate's next request builds its store from the same binding.
    const reads = kv.counts.reads;
    await putDeadlineMarker(readDeadlineMarkerStore(kv), deadline, new Date(now.getTime() + HOUR));
    expect(kv.counts.reads).toBe(reads);
  });

  it('fails a writer\'s transaction on any other KV failure', async () => {
    const kv = createFakeKV();
    kv.fail();
    await expect(putDeadlineMarker(readDeadlineMarkerStore(kv), deadline, now)).rejects.toMatchObject({ code: 'ERR_INTERNAL' });
    expect(kv.values.size).toBe(0);
  });
});
