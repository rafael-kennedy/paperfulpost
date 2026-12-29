// Account exports a day after creation: each stored object is removed,
// then its row forgets it, one by one, so a failed removal stays due for
// the next pass.
import { sql } from 'drizzle-orm';
import { z } from 'zod';
import { queryRows } from '@/database/database-contract';
import { removeStoredObjects } from '@/files/files-contract';
import { runAsDeadlines, type DeadlinePassDeps } from '@/deadlines/deadline-pass-deps';
import { runDueSubjects, type DeadlineClassRun } from '@/deadlines/run-due-subjects';

const keySchema = z.object({ object_key: z.string().nullable() });

async function removeExport(deps: DeadlinePassDeps, exportID: string): Promise<void> {
  const [row] = await runAsDeadlines(deps, async (tx) => queryRows(tx, sql`select retention_export_object(${exportID}) as object_key`));
  const objectKey = keySchema.parse(row).object_key;
  if (objectKey === null) return;
  await removeStoredObjects(deps, [objectKey]);
  await runAsDeadlines(deps, async (tx) => tx.execute(sql`select retention_export_removed(${exportID})`));
}

export async function runExportRetention(deps: DeadlinePassDeps, limit: number): Promise<DeadlineClassRun> {
  return runDueSubjects(deps, { queue: 'deadlines:account_exports', list: sql`select id from retention_export_due(${limit})` }, removeExport);
}
