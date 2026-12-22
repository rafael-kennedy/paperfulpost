// An admin's work on one request outside any intake: a staff cancel
// through the shared transition, and setting or releasing a legal hold.
// Each binds the request to the admin's transaction first
// (staff_cancel_request_bind, staff_set_legal_hold).
import { sql } from 'drizzle-orm';
import { z } from 'zod';
import { MODES } from '@/accounts/accounts-shared';
import type { STAFF_CANCEL_DETAILS } from '@/admin/admin-shared';
import { queryRows, type AppTransaction } from '@/database/database-contract';
import { putDeadlineMarker } from '@/deadlines/deadlines-contract';
import { signReceiptAddendum } from '@/receipts/receipts-contract';
import { transitionSignatureRequest } from '@/requests/requests-contract';
import { runStaffTransaction, type StaffCall } from '@/staff/staff-contract';
import { enqueueOutboxRows } from '@/webhooks/webhooks-contract';

const holdRowSchema = z.object({ changed: z.boolean(), mode: z.enum(MODES) });

type Cancel = { readonly requestID: string; readonly statusDetail: (typeof STAFF_CANCEL_DETAILS)[number] };

export async function cancelRequestAsStaff(call: StaffCall, cancel: Cancel): Promise<void> {
  const { requestID } = cancel;
  const recorded = await runStaffTransaction(call.deps, call.login, async (tx) => {
    await queryRows(tx, sql`select staff_cancel_request_bind(${requestID})`);
    return transitionSignatureRequest(tx, call.deps, { requestID, status: 'canceled', statusDetail: cancel.statusDetail, outcome: null, source: 'staff' });
  });
  await enqueueOutboxRows(call.deps.queue, [recorded.outboxID]);
}

const retentionDueSchema = z.object({ due: z.coerce.date().nullable() });

// A released hold lets retention go on: the deadlines pass skipped the
// request while it was held, so a marker wakes it for whatever is due.
async function putReleasedHoldMarker(tx: AppTransaction, call: StaffCall, requestID: string): Promise<void> {
  const { due } = retentionDueSchema.parse((await queryRows(tx, sql`select retention_request_next_due(${requestID}) as due`))[0]);
  if (due !== null) await putDeadlineMarker(call.deps.deadlines, { dueAt: due, granularity: 'hour' }, call.deps.clock.now());
}

// A request that already has its receipt gets an addendum for the new
// custody entry. Answers whether the hold changed.
export async function setLegalHold(call: StaffCall, hold: { readonly requestID: string; readonly hold: boolean }): Promise<boolean> {
  const { requestID } = hold;
  return runStaffTransaction(call.deps, call.login, async (tx) => {
    const row = holdRowSchema.parse((await queryRows(tx, sql`select * from staff_set_legal_hold(${requestID}, ${hold.hold})`))[0]);
    if (!row.changed) return false;
    await signReceiptAddendum(tx, call.deps.vault, { requestID, mode: row.mode, actingAs: 'staff' });
    if (!hold.hold) await putReleasedHoldMarker(tx, call, requestID);
    return true;
  });
}
