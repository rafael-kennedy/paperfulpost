// The custodian's file step at the end of an intake, under their claim:
// each request's paper the envelope brought goes into a numbered sleeve
// or, when nothing keeps it, into the shredder before a witness. Filing a
// hold puts the deadline marker for its end; filing for a frozen account
// puts the marker 90 days after receipt, when a still-suspended account's
// paper goes down the destroy path. The intake closes once nothing is
// left to file or shred.
import { sql } from 'drizzle-orm';
import { z } from 'zod';
import { DAY } from '@/clock/clock-contract';
import { queryRows } from '@/database/database-contract';
import { putDeadlineMarker } from '@/deadlines/deadlines-contract';
import { finishOriginalChange } from '@/originals/finish-original-change';
import { fileSheetItemSchema, type FileSheetItem } from '@/originals/originals-shared';
import { runStaffTransaction, type StaffCall } from '@/staff/staff-contract';
import { enqueueOutboxRows } from '@/webhooks/webhooks-contract';

const FROZEN_FILED_DESTROY_DAYS = 90;

export async function readFileSheet(call: StaffCall, intakeID: string): Promise<FileSheetItem[]> {
  const rows = await runStaffTransaction(call.deps, call.login, async (tx) => queryRows(tx, sql`select * from staff_file_sheet(${intakeID})`));
  return rows.map((row) => fileSheetItemSchema.parse(row));
}

const filedRowSchema = z.object({
  filed_for_hold: z.boolean(), closed: z.boolean(), hold_until: z.coerce.date().nullable(), frozen_received_at: z.coerce.date().nullable(),
  intake_state: z.string().nullable(),
});

const shreddedRowSchema = z.object({ closed: z.boolean(), intake_state: z.string().nullable() });

export type Disposed = { readonly intakeState: string | null };

export async function fileOriginal(call: StaffCall, intakeID: string, filed: { readonly requestID: string; readonly sleeve: string }): Promise<Disposed> {
  const { deps } = call;
  const done = await runStaffTransaction(deps, call.login, async (tx) => {
    await queryRows(tx, sql`select staff_request_bind(${intakeID}, ${filed.requestID})`);
    const row = filedRowSchema.parse((await queryRows(tx, sql`select * from staff_original_file(${intakeID}, ${filed.requestID}, ${filed.sleeve})`))[0]);
    const now = deps.clock.now();
    if (row.hold_until !== null) await putDeadlineMarker(deps.deadlines, { dueAt: row.hold_until, granularity: 'hour' }, now);
    if (row.frozen_received_at !== null) {
      await putDeadlineMarker(deps.deadlines, { dueAt: new Date(row.frozen_received_at.getTime() + FROZEN_FILED_DESTROY_DAYS * DAY), granularity: 'hour' }, now);
    }
    const recorded = await finishOriginalChange(tx, deps, { requestID: filed.requestID, disposed: row.filed_for_hold, closed: row.closed });
    return { recorded, intakeState: row.intake_state };
  });
  if (done.recorded !== null) await enqueueOutboxRows(deps.queue, [done.recorded.outboxID]);
  return { intakeState: done.intakeState };
}

export async function shredAtIntake(call: StaffCall, intakeID: string, shredded: { readonly requestID: string; readonly witnessID: string }): Promise<Disposed> {
  const { deps } = call;
  const done = await runStaffTransaction(deps, call.login, async (tx) => {
    await queryRows(tx, sql`select staff_request_bind(${intakeID}, ${shredded.requestID})`);
    const row = shreddedRowSchema.parse((await queryRows(tx,
      sql`select * from staff_original_shred_at_intake(${intakeID}, ${shredded.requestID}, ${shredded.witnessID})`))[0]);
    const recorded = await finishOriginalChange(tx, deps, { requestID: shredded.requestID, disposed: true, closed: row.closed });
    return { recorded, intakeState: row.intake_state };
  });
  if (done.recorded !== null) await enqueueOutboxRows(deps.queue, [done.recorded.outboxID]);
  return { intakeState: done.intakeState };
}
