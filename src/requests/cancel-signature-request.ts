// POST /v1/signature_requests/{id}/cancel (plan 0006, API): revokes both
// links at once and refunds every line not yet settled. Only a request
// that waits on its signer or on the account can be canceled; once pages
// arrive, staff work has begun. Unit 4 records signature_request.canceled.
import { and, eq, inArray, sql } from 'drizzle-orm';
import { refundOpenCharges } from '@/billing/billing-contract';
import { createAppError } from '@/errors/app-error';
import { requestsTable } from '@/requests/requests-schema';
import { retrieveSignatureRequest } from '@/requests/read-signature-requests';
import { readRequestSealings } from '@/requests/requests-contract';
import type { SignatureRequestObject } from '@/requests/signature-request-schemas';
import type { BindClaim, IdempotentOutcome } from '@/idempotency/idempotency-contract';
import { runAccountTransaction, type APIContext } from '@/server/api-context';

const CANCELABLE = ['awaiting_signer', 'requires_action'];

// bind (V4-1): a retry after a lost response replays the cancel instead of
// answering request_not_cancelable.
export async function cancelSignatureRequest(c: APIContext, requestID: string, bind: BindClaim): Promise<IdempotentOutcome<SignatureRequestObject>> {
  const now = c.var.deps.clock.now();
  const sealing = await runAccountTransaction(c, async (tx) => {
    await bind(tx, requestID);
    const found = await tx.select({ status: requestsTable.status }).from(requestsTable).where(eq(requestsTable.id, requestID)).for('update');
    const status = found[0]?.status;
    if (status === undefined) throw createAppError('ERR_NOT_FOUND');
    if (!CANCELABLE.includes(status)) throw createAppError('ERR_REQUEST_NOT_CANCELABLE');
    await tx.update(requestsTable).set({
      status: 'canceled', statusDetail: 'by_caller', canceledAt: now, updatedAt: now, signerTokenHMAC: null, signerLinkHMAC: null, pdfTokenHMAC: null,
    }).where(and(eq(requestsTable.id, requestID), inArray(requestsTable.status, CANCELABLE)));
    await refundOpenCharges(tx, requestID);
    await tx.execute(sql`select custody_append(${requestID}, 'request.canceled', '{"by":"caller"}'::jsonb)`);
    return (await readRequestSealings(tx, [requestID])).get(requestID) ?? null;
  });
  const body = await retrieveSignatureRequest(c, requestID);
  return { body, savedBody: body, sealing };
}
