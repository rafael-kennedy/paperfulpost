// POST /v1/signature_requests/{id}/cancel: revokes both
// links at once and refunds every line not yet settled. Only a request
// that waits on its signer or on the account can be canceled; once pages
// arrive, staff work has begun. A request at printing with a letter task
// and no tracking ID is refused too: the task may be posting to Lob, and a
// refund then would pay for a letter that is still printed and mailed. Once
// Lob accepts (the letter line settles) or definitively rejects (the
// request is canceled with lob_failure), that window has closed. The change
// goes through the shared transition, which records
// signature_request.canceled.
import { eq } from 'drizzle-orm';
import type { AppTransaction } from '@/database/database-contract';
import { createAppError } from '@/errors/app-error';
import { requestsTable } from '@/requests/requests-schema';
import { retrieveSignatureRequest } from '@/requests/read-signature-requests';
import { readRequestSealing, transitionSignatureRequest, type TransitionDeps } from '@/requests/requests-contract';
import type { SignatureRequestObject } from '@/requests/signature-request-schemas';
import type { BindClaim, IdempotentOutcome } from '@/idempotency/idempotency-contract';
import { runAccountTransaction, type AccountScope } from '@/api-kit/api-context';
import { hasSendLetterTask } from '@/tasks/tasks-contract';
import { enqueueOutboxRows } from '@/webhooks/webhooks-contract';

// What this file reaches besides the database and the clock.
type Scope = AccountScope<keyof TransitionDeps | 'queue'>;

const CANCELABLE = ['awaiting_signer', 'requires_action'];

type CancelCandidate = { readonly status: string; readonly statusDetail: string | null; readonly mailTrackingID: string | null };

async function isCancelable(tx: AppTransaction, requestID: string, request: CancelCandidate): Promise<boolean> {
  if (!CANCELABLE.includes(request.status)) return false;
  if (request.statusDetail !== 'printing' || request.mailTrackingID !== null) return true;
  return !(await hasSendLetterTask(tx, requestID));
}

// bind: a retry after a lost response replays the cancel instead of
// answering request_not_cancelable.
export async function cancelSignatureRequest(scope: Scope, requestID: string, bind: BindClaim): Promise<IdempotentOutcome<SignatureRequestObject>> {
  const deps = scope.deps;
  const canceled = await runAccountTransaction(scope, async (tx) => {
    await bind(tx, requestID);
    const found = await tx.select({ status: requestsTable.status, statusDetail: requestsTable.statusDetail, mailTrackingID: requestsTable.mailTrackingID })
      .from(requestsTable).where(eq(requestsTable.id, requestID)).for('update');
    const request = found[0];
    if (request === undefined) throw createAppError('ERR_NOT_FOUND');
    if (!(await isCancelable(tx, requestID, request))) throw createAppError('ERR_REQUEST_NOT_CANCELABLE');
    const recorded = await transitionSignatureRequest(tx, deps, { requestID, status: 'canceled', statusDetail: 'by_caller', outcome: null, source: 'caller' });
    return { recorded, sealing: await readRequestSealing(tx, requestID) };
  });
  await enqueueOutboxRows(deps.queue, [canceled.recorded.outboxID]);
  const body = await retrieveSignatureRequest(scope, requestID);
  return { body, savedBody: body, sealing: canceled.sealing };
}
