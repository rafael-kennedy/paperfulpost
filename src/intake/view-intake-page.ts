// A staff document view: staff_page_view checks the claim, derives the
// object from the intake and page rows and audits the view; only then is
// a short-lived link minted for the files Worker's staff door (/s/), which
// re-derives and re-checks all of it when the link is fetched.
import { sql } from 'drizzle-orm';
import { z } from 'zod';
import { queryRows } from '@/database/database-contract';
import { createAppError } from '@/errors/app-error';
import { createStaffLinkPath, DOWNLOAD_LINK_MS, type StaffViewKind } from '@/files/files-contract';
import { runStaffTransaction, type StaffCall } from '@/staff/staff-contract';

const viewRowSchema = z.object({ object_key: z.string(), staff_id: z.string() });

type PageView = { readonly scanPage: number | null; readonly kind: StaffViewKind };

export async function viewIntakePage(call: StaffCall, intakeID: string, view: PageView): Promise<string> {
  const rows = await runStaffTransaction(call.deps, call.login, async (tx) => queryRows(tx,
    sql`select * from staff_page_view(${intakeID}, ${view.scanPage}::integer, ${view.kind})`));
  if (rows[0] === undefined) throw createAppError('ERR_NOT_FOUND');
  const row = viewRowSchema.parse(rows[0]);
  const path = await createStaffLinkPath(call.deps.secrets.staffFilesLinkKey, {
    intakeID, scanPage: view.scanPage, kind: view.kind, objectKey: row.object_key, staffID: row.staff_id,
    expiresAt: call.deps.clock.now().getTime() + DOWNLOAD_LINK_MS,
  });
  return new URL(path, call.deps.filesOrigin).toString();
}
