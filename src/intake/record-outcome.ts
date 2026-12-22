// The step that concludes one request of a split intake, through the
// shared transition, by the role whose step it is: the verifier's outcome
// at the check step (staff_intake_outcome: refused, or what a signed
// return leads to from the checks), or the attester's at the attest step
// (staff_attest), which settles the attestation line first. Both refuse a
// frozen account's request.
import { sql, type SQL } from 'drizzle-orm';
import { z } from 'zod';
import { settleCharges } from '@/billing/billing-contract';
import { queryRows, type AppTransaction } from '@/database/database-contract';
import { ATTESTATION_FINDINGS } from '@/intake/intake-shared';
import { REQUEST_OUTCOMES, REQUEST_STATUSES } from '@/requests/requests-shared';
import { transitionSignatureRequest } from '@/requests/requests-contract';
import { runStaffTransaction, type StaffCall } from '@/staff/staff-contract';
import { enqueueOutboxRows } from '@/webhooks/webhooks-contract';

const stepRowSchema = z.object({
  status: z.enum(REQUEST_STATUSES), status_detail: z.string().nullable(), outcome: z.enum(REQUEST_OUTCOMES).nullable(),
  result_scan_file_id: z.string().nullable(),
});

type Conclusion = {
  readonly requestID: string;
  // The staff_* call answering the step, run after the request is bound.
  readonly decide: SQL;
  // Run after the decision, before the transition.
  readonly before?: (tx: AppTransaction) => Promise<void>;
};

async function concludeRequest(call: StaffCall, intakeID: string, conclusion: Conclusion): Promise<void> {
  const { requestID } = conclusion;
  const recorded = await runStaffTransaction(call.deps, call.login, async (tx) => {
    await queryRows(tx, sql`select staff_request_bind(${intakeID}, ${requestID})`);
    const step = stepRowSchema.parse((await queryRows(tx, conclusion.decide))[0]);
    await conclusion.before?.(tx);
    return transitionSignatureRequest(tx, call.deps, {
      requestID, status: step.status, statusDetail: step.status_detail, outcome: step.outcome, source: 'intake',
      custody: { intake_id: intakeID }, ...(step.result_scan_file_id === null ? {} : { resultScanFileID: step.result_scan_file_id }),
    });
  });
  await enqueueOutboxRows(call.deps.queue, [recorded.outboxID]);
}

type Outcome = { readonly requestID: string; readonly outcome: 'signed' | 'refused' };

export async function recordOutcome(call: StaffCall, intakeID: string, decided: Outcome): Promise<void> {
  await concludeRequest(call, intakeID, {
    requestID: decided.requestID, decide: sql`select * from staff_intake_outcome(${intakeID}, ${decided.requestID}, ${decided.outcome})`,
  });
}

type Attestation = {
  readonly requestID: string;
  readonly checklist: Readonly<Record<'pen_impression' | 'surface_ink' | 'varying_pressure' | 'no_toner_sheen' | 'examined_original', boolean>>;
  readonly outcome: (typeof ATTESTATION_FINDINGS)[number];
};

export async function recordAttestation(call: StaffCall, intakeID: string, attested: Attestation): Promise<void> {
  const { requestID } = attested;
  await concludeRequest(call, intakeID, {
    requestID,
    decide: sql`select * from staff_attest(${intakeID}, ${requestID}, ${JSON.stringify(attested.checklist)}::jsonb, ${attested.outcome})`,
    before: async (tx) => settleCharges(tx, requestID, 'attestation_done'),
  });
}
