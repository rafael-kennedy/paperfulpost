// Marker keys in the DEADLINES KV namespace: due:YYYY-MM-DDTHH, a UTC hour.
// A marker names the end of its due period, so every row it stands for is
// due by the time a pass lists it: an hourly deadline rounds up to the
// hour, and never names an hour before the next one, so a pass that has
// already started cannot list and delete a marker whose commit it did not
// see; a daily one names the midnight after its due day.
import { HOUR } from '@/clock/clock-contract';

export type DeadlineGranularity = 'hour' | 'day';

export type Deadline = { readonly dueAt: Date; readonly granularity: DeadlineGranularity };

export const DEADLINE_MARKER_PREFIX = 'due:';

const DAY = 24 * HOUR;

// The nightly IV-MTR pull has markers of its own, due:imb:YYYY-MM-DDTHH.
// They sort after every hour's key, so they never wake the deadlines pass.
export const IMB_MARKER_PREFIX = `${DEADLINE_MARKER_PREFIX}imb:`;
const IMB_PULL_HOUR_UTC = 8;

export function readImbMarkerKeyForHour(hourStart: number): string {
  return `${IMB_MARKER_PREFIX}${new Date(hourStart).toISOString().slice(0, 13)}`;
}

// The next pull at least two hours off, so a writer whose commit the pull
// at that hour cannot see names the night after.
export function readNextImbMarkerKey(now: Date): string {
  const offset = IMB_PULL_HOUR_UTC * HOUR;
  return readImbMarkerKeyForHour(Math.ceil((readHourStart(now) + 2 * HOUR - offset) / DAY) * DAY + offset);
}

export function readMarkerKeyForHour(hourStart: number): string {
  return `${DEADLINE_MARKER_PREFIX}${new Date(hourStart).toISOString().slice(0, 13)}`;
}

export function readHourStart(at: Date): number {
  return Math.floor(at.getTime() / HOUR) * HOUR;
}

export function readDeadlineMarkerKey(deadline: Deadline, now: Date): string {
  const due = deadline.dueAt.getTime();
  if (deadline.granularity === 'day') return readMarkerKeyForHour(Math.floor(due / DAY) * DAY + DAY);
  return readMarkerKeyForHour(Math.max(Math.ceil(due / HOUR) * HOUR, readHourStart(now) + HOUR));
}
