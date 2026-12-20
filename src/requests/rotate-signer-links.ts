// POST /v1/signature_requests/{id}/signer_link: issues new signer and PDF
// links and revokes the old ones in the same update, for a caller who lost
// the create response (replays never return links). Only while a link may
// be live (plan 0006 lifetime rule, R3-1). In test mode links live 24 hours
// from the request's creation, and rotation does not extend that (decision
// A4, verify-13 V13-4), so a test request older than that is refused. The
// audit row comes from the trigger.
import { and, eq, gt, inArray, isNull, or } from 'drizzle-orm';
import { HOUR } from '@/clock/clock-contract';
import { createAppError } from '@/errors/app-error';
import { issueSignerLinks } from '@/requests/issue-signer-links';
import { requestsTable } from '@/requests/requests-schema';
import { retrieveSignatureRequest } from '@/requests/read-signature-requests';
import { readRequestSealing } from '@/requests/requests-contract';
import type { SignatureRequestObject } from '@/requests/signature-request-schemas';
import type { BindClaim, IdempotentOutcome } from '@/idempotency/idempotency-contract';
import { runAccountTransaction, type AccountScope } from '@/api-kit/api-context';

// What this file reaches besides the database and the clock.
type Scope = AccountScope<'vault' | 'origins' | 'secrets'>;

const TEST_LINK_HOURS = 24;

// bind (V4-1): a retry after a lost response replays the request without
// links instead of rotating them again.
export async function rotateSignerLinks(scope: Scope, requestID: string, bind: BindClaim): Promise<IdempotentOutcome<SignatureRequestObject>> {
  const deps = scope.deps;
  const issued = await issueSignerLinks(deps);
  const now = deps.clock.now();
  const sealing = await runAccountTransaction(scope, async (tx) => {
    await bind(tx, requestID);
    const exists = await tx.select({ id: requestsTable.id }).from(requestsTable).where(eq(requestsTable.id, requestID));
    if (exists.length === 0) throw createAppError('ERR_NOT_FOUND');
    const linkable = and(
      eq(requestsTable.id, requestID), isNull(requestsTable.dataDeletedAt), gt(requestsTable.expiresAt, now),
      or(eq(requestsTable.mode, 'live'), gt(requestsTable.createdAt, new Date(now.getTime() - TEST_LINK_HOURS * HOUR))),
      or(inArray(requestsTable.status, ['awaiting_signer', 'requires_action']), and(eq(requestsTable.status, 'processing'), eq(requestsTable.statusDetail, 'received'))),
    );
    const updated = await tx.update(requestsTable).set({ ...issued.columns, updatedAt: now }).where(linkable).returning({ id: requestsTable.id });
    if (updated.length === 0) throw createAppError('ERR_LINKS_UNAVAILABLE');
    return readRequestSealing(tx, requestID);
  });
  const body = await retrieveSignatureRequest(scope, requestID, issued.links);
  return { body, savedBody: { ...body, signer_url: null, pdf_url: null }, sealing };
}
