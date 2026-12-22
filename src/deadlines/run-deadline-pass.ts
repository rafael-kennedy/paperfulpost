// The hourly pass. It lists the due: markers up to the current hour (one
// KV list) and returns without a database connection when none is due.
// Otherwise it runs every deadline class, each bounded to
// DEADLINE_PASS_BOUND items, and after each puts that class's next marker:
// the next hour when the class hit its bound, else the earliest due time
// it has left. Only then, after every class succeeded, does it delete the
// markers it listed, and only those of hours before the one it started
// in: a writer whose transaction the pass could not see has put a marker
// for a later hour, and a marker of the current hour costs at most one
// more pass.
import { sql } from 'drizzle-orm';
import { z } from 'zod';
import { queryRows } from '@/database/database-contract';
import { putDeadlineMarker } from '@/deadlines/deadlines-contract';
import { logEvent, METRIC_DEADLINE_CLASS_RUN } from '@/logging/logging-contract';
import { ALERT_DEADLINES_PASS_FAILED } from '@/ops-alerts/ops-alerts-shared';
import { DEADLINE_CLASS_NAMES, DEADLINE_CLASSES, type DeadlineClassName } from '@/deadlines/deadline-classes';
import type { DeadlineClassRun } from '@/deadlines/run-due-subjects';
import { runAsDeadlines, type DeadlinePassDeps } from '@/deadlines/deadline-pass-deps';
import { DEADLINE_MARKER_PREFIX, readHourStart, readMarkerKeyForHour } from '@/deadlines/read-deadline-marker-key';

const DEADLINE_PASS_BOUND = 500;

type ClassReport = DeadlineClassRun & { readonly deadlineClass: DeadlineClassName; readonly bounded: boolean };

export type DeadlinePassReport = { readonly dueMarkers: number; readonly classes: readonly ClassReport[] };

const nextDueSchema = z.object({ due: z.coerce.date().nullable() });

async function readNextDue(deps: DeadlinePassDeps, deadlineClass: DeadlineClassName): Promise<Date | null> {
  const [row] = await runAsDeadlines(deps, async (tx) => queryRows(tx, sql`select deadline_next_due(${deadlineClass}) as due`));
  return nextDueSchema.parse(row).due;
}

async function runClass(deps: DeadlinePassDeps, deadlineClass: DeadlineClassName): Promise<ClassReport> {
  const { granularity, runDue } = DEADLINE_CLASSES[deadlineClass];
  const run = await runDue(deps, DEADLINE_PASS_BOUND);
  const bounded = run.processed >= DEADLINE_PASS_BOUND;
  const now = deps.clock.now();
  const next = bounded ? { dueAt: now, granularity: 'hour' as const } : { dueAt: await readNextDue(deps, deadlineClass), granularity };
  if (next.dueAt !== null) await putDeadlineMarker(deps.markers, { dueAt: next.dueAt, granularity: next.granularity }, now);
  logEvent({ level: 'info', metric: METRIC_DEADLINE_CLASS_RUN, deadline: deadlineClass, processed: run.processed, failed: run.failed, bounded });
  return { deadlineClass, ...run, bounded };
}

// Null when no marker was due and the database was not touched.
export async function runDeadlinePass(deps: DeadlinePassDeps): Promise<DeadlinePassReport | null> {
  const currentHour = readMarkerKeyForHour(readHourStart(deps.clock.now()));
  const due = (await deps.markers.listKeys(DEADLINE_MARKER_PREFIX)).filter((key) => key <= currentHour);
  if (due.length === 0) return null;
  const classes: ClassReport[] = [];
  for (const deadlineClass of DEADLINE_CLASS_NAMES) classes.push(await runClass(deps, deadlineClass));
  for (const key of due) {
    if (key < currentHour) await deps.markers.delete(key);
  }
  const failed = classes.reduce((total, run) => total + run.failed, 0);
  if (failed > 0) await deps.alertOperator(ALERT_DEADLINES_PASS_FAILED, { failed });
  return { dueMarkers: due.length, classes };
}
