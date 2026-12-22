// A deadline class that works on its due subjects one by one: it lists
// them in one transaction, then runs each on its own, so one that fails is
// logged and stays due (the class's next marker then names the next hour)
// while the others go ahead.
import type { SQL } from 'drizzle-orm';
import { z } from 'zod';
import { queryRows } from '@/database/database-contract';
import { toAppError } from '@/errors/app-error';
import { logDebugCause, logEvent } from '@/logging/logging-contract';
import { runAsDeadlines, type DeadlinePassDeps } from '@/deadlines/deadline-pass-deps';

export type DeadlineClassRun = { readonly processed: number; readonly failed: number };

const dueSchema = z.object({ id: z.string() });

export async function runDueSubjects(
  deps: DeadlinePassDeps,
  due: { readonly queue: string; readonly list: SQL },
  work: (deps: DeadlinePassDeps, subjectID: string) => Promise<void>,
): Promise<DeadlineClassRun> {
  const rows = await runAsDeadlines(deps, async (tx) => queryRows(tx, due.list));
  let failed = 0;
  for (const row of rows) {
    try {
      await work(deps, dueSchema.parse(row).id);
    } catch (error) {
      failed += 1;
      logEvent({ level: 'error', code: toAppError(error).code, queue: due.queue });
      logDebugCause(error);
    }
  }
  return { processed: rows.length, failed };
}
