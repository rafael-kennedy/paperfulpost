// The review of one request of a claimed intake: its sheet, the one answer
// to its pages (staff_review), and the look at the ink when it ordered one
// (staff_attest), which settles the attestation line first. The database
// decides the step an answer leads to; the shared transition takes it.
// Changing an answer fires signature_request.corrected, before the event
// of the step it leads to, if any. Both refuse a frozen account's request.
import { sql } from 'drizzle-orm';
import { z } from 'zod';
import { settleCharges } from '@/billing/billing-contract';
import { queryRows } from '@/database/database-contract';
import { createAppError } from '@/errors/app-error';
import type { RecordedEvent } from '@/events/events-contract';
import { checkSheetSchema, type AttestBody, type CheckSheet, type ReviewBody } from '@/intake/intake-shared';
import { closeCorrectedRequest } from '@/originals/originals-contract';
import { recordCorrectedEvent, transitionSignatureRequest, type RequestStep } from '@/requests/requests-contract';
import { REQUEST_OUTCOMES, REQUEST_STATUSES } from '@/requests/requests-shared';
import { runStaffTransaction, type StaffCall } from '@/staff/staff-contract';
import { enqueueOutboxRows } from '@/webhooks/webhooks-contract';

export async function readCheckSheet(call: StaffCall, intakeID: string, requestID: string): Promise<CheckSheet> {
  const rows = await runStaffTransaction(call.deps, call.login, async (tx) => queryRows(tx, sql`select * from staff_check_sheet(${intakeID}, ${requestID})`));
  if (rows[0] === undefined) throw createAppError('ERR_NOT_FOUND');
  return checkSheetSchema.parse(rows[0]);
}

const stepRowSchema = z.object({
  status: z.enum(REQUEST_STATUSES), status_detail: z.string().nullable(), outcome: z.enum(REQUEST_OUTCOMES).nullable(),
  result_scan_file_id: z.string().nullable(),
});
const reviewRowSchema = z.discriminatedUnion('changed', [
  z.object({ changed: z.literal(false) }),
  stepRowSchema.extend({ changed: z.literal(true), correction: z.boolean(), moves: z.boolean() }),
]);

function toRequestStep(row: z.infer<typeof stepRowSchema>, intakeID: string, requestID: string): RequestStep {
  return {
    requestID, status: row.status, statusDetail: row.status_detail, outcome: row.outcome, source: 'intake',
    custody: { intake_id: intakeID }, ...(row.result_scan_file_id === null ? {} : { resultScanFileID: row.result_scan_file_id }),
  };
}

export async function reviewRequest(call: StaffCall, intakeID: string, body: ReviewBody): Promise<void> {
  const requestID = body.request_id;
  const recorded = await runStaffTransaction(call.deps, call.login, async (tx) => {
    await queryRows(tx, sql`select staff_request_bind(${intakeID}, ${requestID})`);
    const row = reviewRowSchema.parse((await queryRows(tx,
      sql`select * from staff_review(${intakeID}, ${requestID}, ${body.answer}, ${`{${body.blank_fields.join(',')}}`}::integer[])`))[0]);
    if (!row.changed) return [];
    const events: RecordedEvent[] = [];
    if (row.correction) events.push(await recordCorrectedEvent(tx, call.deps, requestID));
    if (row.moves) events.push(await transitionSignatureRequest(tx, call.deps, toRequestStep(row, intakeID, requestID)));
    // A request completed by a changed answer whose paper was already
    // filed closes now; one closed before gets an addendum for it.
    if (row.correction) await closeCorrectedRequest(tx, call.deps, requestID);
    return events;
  });
  await enqueueOutboxRows(call.deps.queue, recorded.map((event) => event.outboxID));
}

export async function recordAttestation(call: StaffCall, intakeID: string, body: AttestBody): Promise<void> {
  const requestID = body.request_id;
  const recorded = await runStaffTransaction(call.deps, call.login, async (tx) => {
    await queryRows(tx, sql`select staff_request_bind(${intakeID}, ${requestID})`);
    const row = stepRowSchema.parse((await queryRows(tx, sql`select * from staff_attest(${intakeID}, ${requestID}, ${body.outcome})`))[0]);
    await settleCharges(tx, requestID, 'attestation_done');
    return transitionSignatureRequest(tx, call.deps, toRequestStep(row, intakeID, requestID));
  });
  await enqueueOutboxRows(call.deps.queue, [recorded.outboxID]);
}
