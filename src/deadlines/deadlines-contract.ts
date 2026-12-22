// Deadline markers in the DEADLINES KV namespace: a key due:YYYY-MM-DDTHH
// tells the deadlines Worker's hourly pass that some row is due by that
// hour, so an idle pass opens no database connection. A marker names the
// end of its due period: an hourly deadline rounds up to the hour (and is
// never earlier than the next hour, so a pass that starts after the
// commit sees it); a daily one names the midnight after its due day.
// Writers put the marker before their transaction commits: a failed put
// aborts the work, so a deadline never exists without its marker.
//
// This is the narrow writer side only. The deadlines Worker, its pass and
// the per-isolate memo of written keys are still to be built with it.
import { HOUR } from '@/clock/clock-contract';
import { AppError, createAppError } from '@/errors/app-error';
import type { MarkerStore } from '@/events/events-contract';

export type DeadlineGranularity = 'hour' | 'day';

const DAY = 24 * HOUR;

function roundUp(at: number, step: number): number {
  return Math.ceil(at / step) * step;
}

// The marker key for a deadline, given the time it is written.
function readDeadlineMarkerKey(deadline: { readonly dueAt: Date; readonly granularity: DeadlineGranularity }, now: Date): string {
  const due = deadline.dueAt.getTime();
  const end = deadline.granularity === 'day'
    ? Math.floor(due / DAY) * DAY + DAY
    : Math.max(roundUp(due, HOUR), Math.floor(now.getTime() / HOUR) * HOUR + HOUR);
  return `due:${new Date(end).toISOString().slice(0, 13)}`;
}

// Reads first and puts only when absent. A put the store refuses as rate
// limited (the same key written within the second) counts as written.
export async function putDeadlineMarker(
  store: MarkerStore,
  deadline: { readonly dueAt: Date; readonly granularity: DeadlineGranularity },
  now: Date,
): Promise<void> {
  const key = readDeadlineMarkerKey(deadline, now);
  if ((await store.get(key)) !== null) return;
  try {
    await store.put(key, now.toISOString());
  } catch (error) {
    if (error instanceof AppError && error.code === 'ERR_RATE_LIMITED') return;
    throw createAppError('ERR_INTERNAL', error);
  }
}
