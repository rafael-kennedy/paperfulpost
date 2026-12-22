// Request data past its retention, one request per transaction: the
// signer's name and address and the caller's PDFs 90 days after the end
// (30 in test mode), the scans at scan_retention_days, and every part at
// once for a closed account or a frozen account's destroy path
// (retention-functions.sql decides which is due). A frozen account's
// request that can still be canceled is canceled first, by_staff, through
// the shared transition. Each deletion is a custody entry, and a request
// with a receipt gets an addendum for it. The stored objects of deleted
// parts are then removed one by one and forgotten after each removal, so a
// failure leaves the rest due for the next pass.
import { sql } from 'drizzle-orm';
import { z } from 'zod';
import { MODES } from '@/accounts/accounts-shared';
import { queryRows } from '@/database/database-contract';
import { removeStoredObjects } from '@/files/files-contract';
import { signReceiptAddendum } from '@/receipts/receipts-contract';
import { transitionSignatureRequest } from '@/requests/requests-contract';
import { enqueueOutboxRows } from '@/webhooks/webhooks-contract';
import { runAsDeadlines, type DeadlinePassDeps } from '@/deadlines/deadline-pass-deps';
import { runDueSubjects, type DeadlineClassRun } from '@/deadlines/run-due-subjects';

const boundSchema = z.object({ bound: z.boolean() });
const keySchema = z.object({ object_key: z.string() });
const modeSchema = z.object({ mode: z.enum(MODES) });

async function cancelOnDestroyPath(deps: DeadlinePassDeps, requestID: string): Promise<void> {
  const outboxIDs = await runAsDeadlines(deps, async (tx) => {
    const [row] = await queryRows(tx, sql`select retention_request_cancel_bind(${requestID}) as bound`);
    if (!boundSchema.parse(row).bound) return [];
    const recorded = await transitionSignatureRequest(tx, deps, { requestID, status: 'canceled', statusDetail: 'by_staff', outcome: null, source: 'deadline' });
    return [recorded.outboxID];
  });
  await enqueueOutboxRows(deps.queue, outboxIDs);
}

async function deleteDueParts(deps: DeadlinePassDeps, requestID: string): Promise<string[]> {
  return runAsDeadlines(deps, async (tx) => {
    const keys = (await queryRows(tx, sql`select object_key from retention_request_apply(${requestID})`)).map((row) => keySchema.parse(row).object_key);
    const [request] = await queryRows(tx, sql`select mode from requests where id = ${requestID}`);
    if (request !== undefined) await signReceiptAddendum(tx, deps.vault, { requestID, mode: modeSchema.parse(request).mode, actingAs: 'deadlines' });
    return keys;
  });
}

async function applyRequestRetention(deps: DeadlinePassDeps, requestID: string): Promise<void> {
  await cancelOnDestroyPath(deps, requestID);
  for (const objectKey of await deleteDueParts(deps, requestID)) {
    await removeStoredObjects(deps, [objectKey]);
    await runAsDeadlines(deps, async (tx) => tx.execute(sql`select retention_request_object_removed(${requestID}, ${objectKey})`));
  }
}

export async function runRequestRetention(deps: DeadlinePassDeps, limit: number): Promise<DeadlineClassRun> {
  return runDueSubjects(deps, { queue: 'deadlines:request_retention', list: sql`select id from retention_request_due(${limit})` }, applyRequestRetention);
}
