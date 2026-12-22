// A filed hold whose hold_until has passed: its end is logged on the
// request's custody chain (the custodian's shred list already shows the
// paper), and the request's receipt gets an addendum for it. An extended
// hold is due at its new hold_until.
import { sql } from 'drizzle-orm';
import { z } from 'zod';
import { MODES } from '@/accounts/accounts-shared';
import { queryRows } from '@/database/database-contract';
import { signReceiptAddendum } from '@/receipts/receipts-contract';
import { runAsDeadlines, type DeadlinePassDeps } from '@/deadlines/deadline-pass-deps';
import { runDueSubjects, type DeadlineClassRun } from '@/deadlines/run-due-subjects';

const expiredSchema = z.object({ expired: z.boolean() });
const modeSchema = z.object({ mode: z.enum(MODES) });

async function logHoldExpired(deps: DeadlinePassDeps, requestID: string): Promise<void> {
  await runAsDeadlines(deps, async (tx) => {
    const [row] = await queryRows(tx, sql`select retention_hold_expired(${requestID}) as expired`);
    if (!expiredSchema.parse(row).expired) return;
    const [request] = await queryRows(tx, sql`select mode from requests where id = ${requestID}`);
    await signReceiptAddendum(tx, deps.vault, { requestID, mode: modeSchema.parse(request).mode, actingAs: 'deadlines' });
  });
}

export async function runHoldExpiry(deps: DeadlinePassDeps, limit: number): Promise<DeadlineClassRun> {
  return runDueSubjects(deps, { queue: 'deadlines:hold_expiry', list: sql`select id from retention_hold_expiry_due(${limit})` }, logHoldExpired);
}
