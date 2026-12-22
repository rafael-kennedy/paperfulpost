// An intake's envelope image and return address once their retention
// ends, and its upload once due (after its split, or 90 days after an
// envelope that matched no page arrived): the database clears the return
// address and names the objects, which are removed and forgotten one by
// one. With nothing stored left, the intake's key goes too.
import { sql } from 'drizzle-orm';
import { z } from 'zod';
import { queryRows } from '@/database/database-contract';
import { removeStoredObjects } from '@/files/files-contract';
import { runAsDeadlines, type DeadlinePassDeps } from '@/deadlines/deadline-pass-deps';
import { runDueSubjects, type DeadlineClassRun } from '@/deadlines/run-due-subjects';

const keySchema = z.object({ object_key: z.string() });

async function applyIntakeRetention(deps: DeadlinePassDeps, intakeID: string): Promise<void> {
  const keys = await runAsDeadlines(deps, async (tx) =>
    (await queryRows(tx, sql`select object_key from retention_intake_apply(${intakeID})`)).map((row) => keySchema.parse(row).object_key));
  for (const objectKey of keys) {
    await removeStoredObjects(deps, [objectKey]);
    await runAsDeadlines(deps, async (tx) => tx.execute(sql`select retention_intake_object_removed(${intakeID}, ${objectKey})`));
  }
}

export async function runIntakeRetention(deps: DeadlinePassDeps, limit: number): Promise<DeadlineClassRun> {
  return runDueSubjects(deps, { queue: 'deadlines:intake_retention', list: sql`select id from retention_intake_due(${limit})` }, applyIntakeRetention);
}
