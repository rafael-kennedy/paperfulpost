// The one way Worker code writes a log line. An event is a closed shape of
// error codes, route paths, queue and job names, and counts, so no field can
// carry free text from a request or a database row (Security and privacy:
// the logger accepts only internal and public values, by type).
import { z } from 'zod';
import type { ErrorCode } from '@/errors/errors-shared';

const DEBUG_FLAG = z.object({ OH_DEBUG: z.literal(true) });

// Seconds the oldest committed event of a polled account has waited above
// the event list's horizon, logged past a minute (verify-34, V34-4).
export const METRIC_EVENTS_HORIZON_HELD = 'METRIC_EVENTS_HORIZON_HELD';

export type LogEvent =
  | { readonly level: 'error'; readonly code: ErrorCode; readonly path: string }
  | { readonly level: 'error'; readonly code: ErrorCode; readonly queue: string }
  // OnlyHuman's daily_cron report is removed ("job" is a banned glossary word
  // and paperfulpost has no cron in plan A); unit 4 adds any info events it needs.
  | { readonly level: 'info'; readonly code: ErrorCode; readonly count: number }
  | { readonly level: 'info'; readonly metric: typeof METRIC_EVENTS_HORIZON_HELD; readonly seconds: number };

export function logEvent(event: LogEvent): void {
  const line = JSON.stringify(event);
  if (event.level === 'error') console.error(line);
  else console.log(line);
}

// Tests set OH_DEBUG to see the cause of a 500, which there holds fake data
// only. Nothing in a Worker sets it.
export function logDebugCause(error: unknown): void {
  if (!DEBUG_FLAG.safeParse(globalThis).success) return;
  console.error(error, error instanceof Error ? error.cause : undefined);
}
