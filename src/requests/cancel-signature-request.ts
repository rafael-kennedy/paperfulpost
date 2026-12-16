// POST /v1/signature_requests/{id}/cancel (plan 0006, API): revokes both
// links at once and refunds every line not yet settled. Only a request
// that waits on its signer or on the account can be canceled; once pages
// arrive, staff work has begun. The change goes through the shared
// transition (unit 4), which records signature_request.canceled.
import { eq } from 'drizzle-orm';
import { createAppError } from '@/errors/app-error';
import { requestsTable } from '@/requests/requests-schema';
import { retrieveSignatureRequest } from '@/requests/read-signature-requests';
import { readRequestSealings, transitionSignatureRequest } from '@/requests/requests-contract';
import type { SignatureRequestObject } from '@/requests/signature-request-schemas';
import type { BindClaim, IdempotentOutcome } from '@/idempotency/idempotency-contract';
import { runAccountTransaction, type APIContext } from '@/server/api-context';
import { enqueueOutboxRows } from '@/webhooks/webhooks-contract';

const CANCELABLE = ['awaiting_signer', 'requires_action'];

// bind (V4-1): a retry after a lost response replays the cancel instead of
// answering request_not_cancelable.
export async function cancelSignatureRequest(c: APIContext, requestID: string, bind: BindClaim): Promise<IdempotentOutcome<SignatureRequestObject>> {
  const deps = c.var.deps;
  const canceled = await runAccountTransaction(c, async (tx) => {
    await bind(tx, requestID);
    const found = await tx.select({ status: requestsTable.status }).from(requestsTable).where(eq(requestsTable.id, requestID)).for('update');
    const status = found[0]?.status;
    if (status === undefined) throw createAppError('ERR_NOT_FOUND');
    if (!CANCELABLE.includes(status)) throw createAppError('ERR_REQUEST_NOT_CANCELABLE');
    const recorded = await transitionSignatureRequest(tx, deps, { requestID, status: 'canceled', statusDetail: 'by_caller', outcome: null, source: 'caller' });
    return { recorded, sealing: (await readRequestSealings(tx, [requestID])).get(requestID) ?? null };
  });
  await enqueueOutboxRows(deps.queue, [canceled.recorded.outboxID]);
  const body = await retrieveSignatureRequest(c, requestID);
  return { body, savedBody: body, sealing: canceled.sealing };
}
