// POST /v1/signature_requests/{id}/delete_data. The database
// function refuses an open request with 409 and otherwise removes every
// personal field, metadata copy and index HMAC, revokes the links and drops
// each file's data key in one transaction, so the stored documents cannot
// be opened from then on (crypto-shredding). It returns the keys of
// the objects still stored, also on a repeat call; each is removed and then
// forgotten one by one. If a remove fails the call fails, and a retry
// finishes what is left before the response says the data is gone. The
// custody chain stays, and a request with a receipt gets a signed
// addendum for the deletion entry.
import { sql } from 'drizzle-orm';
import { z } from 'zod';
import { queryRows } from '@/database/database-contract';
import { removeStoredObjects } from '@/files/files-contract';
import { retrieveSignatureRequest } from '@/requests/read-signature-requests';
import type { SignatureRequestObject } from '@/requests/signature-request-schemas';
import type { IdempotentOutcome } from '@/idempotency/idempotency-contract';
import { runAccountTransaction, type AccountScope } from '@/api-kit/api-context';
import { signReceiptAddendum } from '@/receipts/receipts-contract';

// What this file reaches besides the database and the clock.
type Scope = AccountScope<'vault' | 'blobs'>;

const keyRowSchema = z.object({ object_key: z.string() });

export async function deleteRequestData(scope: Scope, requestID: string): Promise<IdempotentOutcome<SignatureRequestObject>> {
  const objectKeys = await runAccountTransaction(scope, async (tx) => {
    const keys = (await queryRows(tx, sql`select object_key from request_delete_data(${requestID})`)).map((row) => keyRowSchema.parse(row).object_key);
    await signReceiptAddendum(tx, scope.deps.vault, { requestID, mode: scope.principal.mode });
    return keys;
  });
  for (const objectKey of objectKeys) {
    await removeStoredObjects(scope.deps, [objectKey]);
    await runAccountTransaction(scope, async (tx) => tx.execute(sql`select request_object_removed(${requestID}, ${objectKey})`));
  }
  const body = await retrieveSignatureRequest(scope, requestID);
  // Nothing about the request is personal any more, so the saved copy is
  // plain.
  return { body, savedBody: body, sealing: null };
}
