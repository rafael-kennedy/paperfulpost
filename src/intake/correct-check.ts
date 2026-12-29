// A correction of one check entry by a verifier holding a claim on the
// intake (staff_correct_check). A wrong entry is never edited away: the
// correction is its own custody entry naming the seq it corrects. A
// corrected field result fires signature_request.corrected. A request
// waiting in requires_action on its checks takes the step a signed return
// now leads to, so a correction that fixes a blank field or a page that
// differs cures it; that change fires corrected too, before its own event.
import { sql } from 'drizzle-orm';
import { z } from 'zod';
import { queryRows } from '@/database/database-contract';
import type { RecordedEvent } from '@/events/events-contract';
import type { CorrectionBody } from '@/intake/intake-shared';
import { closeCorrectedRequest } from '@/originals/originals-contract';
import { recordCorrectedEvent, transitionSignatureRequest } from '@/requests/requests-contract';
import { REQUEST_OUTCOMES, REQUEST_STATUSES } from '@/requests/requests-shared';
import { runStaffTransaction, type StaffCall } from '@/staff/staff-contract';
import { enqueueOutboxRows } from '@/webhooks/webhooks-contract';

const correctedRowSchema = z.object({
  seq: z.number().int(),
  status: z.enum(REQUEST_STATUSES), status_detail: z.string().nullable(),
  verdict_status: z.enum(REQUEST_STATUSES), verdict_detail: z.string().nullable(), verdict_outcome: z.enum(REQUEST_OUTCOMES).nullable(),
  result_scan_file_id: z.string().nullable(),
});
type CorrectedRow = z.infer<typeof correctedRowSchema>;

// The details the checks put a request in, which a correction can cure.
const CHECK_DETAILS: readonly (string | null)[] = ['content_mismatch', 'blank_field', 'unreadable'];

function needsNewStep(row: CorrectedRow): boolean {
  const waitingOnChecks = (row.status === 'requires_action' && CHECK_DETAILS.includes(row.status_detail))
    || (row.status === 'processing' && row.status_detail === 'attesting');
  return waitingOnChecks && (row.verdict_status !== row.status || row.verdict_detail !== row.status_detail);
}

export async function correctCheck(call: StaffCall, intakeID: string, body: CorrectionBody): Promise<number> {
  const requestID = body.request_id;
  const { field } = body.correction;
  const target = field === 'content_result' ? body.correction.scan_page : body.correction.position;
  const correction = { field, target, value: body.correction.value, seq: body.seq, reason: body.reason };
  const done = await runStaffTransaction(call.deps, call.login, async (tx) => {
    await queryRows(tx, sql`select staff_request_bind(${intakeID}, ${requestID})`);
    const row = correctedRowSchema.parse((await queryRows(tx, sql`select * from staff_correct_check(${intakeID}, ${requestID}, ${JSON.stringify(correction)}::jsonb)`))[0]);
    const moves = needsNewStep(row);
    const recorded: RecordedEvent[] = [];
    if (moves || field === 'field_result') recorded.push(await recordCorrectedEvent(tx, call.deps, requestID));
    if (moves) {
      recorded.push(await transitionSignatureRequest(tx, call.deps, {
        requestID, status: row.verdict_status, statusDetail: row.verdict_detail, outcome: row.verdict_outcome, source: 'intake',
        custody: { intake_id: intakeID, correction_seq: String(row.seq) },
        ...(row.result_scan_file_id === null ? {} : { resultScanFileID: row.result_scan_file_id }),
      }));
    }
    // A request completed by this correction whose paper was already
    // filed closes now; one closed before gets an addendum for it.
    await closeCorrectedRequest(tx, call.deps, requestID);
    return { seq: row.seq, outboxIDs: recorded.map((event) => event.outboxID) };
  });
  await enqueueOutboxRows(call.deps.queue, done.outboxIDs);
  return done.seq;
}
