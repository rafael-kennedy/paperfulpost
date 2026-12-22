// The outcome of one request of a split intake, by the verifier holding
// it at its check step: signed or refused, through the shared transition,
// with the request's derived scan as its result. A signed return missing
// a page of the request goes to requires_action / missing_page instead.
// staff_intake_outcome refuses a frozen account's request.
import { sql } from 'drizzle-orm';
import { z } from 'zod';
import { queryRows } from '@/database/database-contract';
import { REQUEST_STATUSES } from '@/requests/requests-shared';
import { transitionSignatureRequest } from '@/requests/requests-contract';
import { runStaffTransaction, type StaffCall } from '@/staff/staff-contract';
import { enqueueOutboxRows } from '@/webhooks/webhooks-contract';

const outcomeRowSchema = z.object({
  status: z.enum(REQUEST_STATUSES), status_detail: z.string().nullable(), outcome: z.enum(['signed', 'refused']).nullable(),
  result_scan_file_id: z.string().nullable(),
});

type Outcome = { readonly requestID: string; readonly outcome: 'signed' | 'refused' };

export async function recordOutcome(call: StaffCall, intakeID: string, decided: Outcome): Promise<void> {
  const recorded = await runStaffTransaction(call.deps, call.login, async (tx) => {
    await queryRows(tx, sql`select staff_request_bind(${intakeID}, ${decided.requestID})`);
    const rows = await queryRows(tx, sql`select * from staff_intake_outcome(${intakeID}, ${decided.requestID}, ${decided.outcome})`);
    const step = outcomeRowSchema.parse(rows[0]);
    return transitionSignatureRequest(tx, call.deps, {
      requestID: decided.requestID, status: step.status, statusDetail: step.status_detail, outcome: step.outcome, source: 'intake',
      custody: { intake_id: intakeID }, ...(step.result_scan_file_id === null ? {} : { resultScanFileID: step.result_scan_file_id }),
    });
  });
  await enqueueOutboxRows(call.deps.queue, [recorded.outboxID]);
}
