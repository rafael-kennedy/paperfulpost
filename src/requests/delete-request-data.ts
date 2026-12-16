// POST /v1/signature_requests/{id}/delete_data (R3-2). The database
// function refuses an open request with 409 and otherwise removes every
// personal field, metadata copy and index HMAC and revokes the links in one
// transaction; the stored documents are then deleted by key, before the
// response says the data is gone. The custody chain stays. If an object
// delete fails after the commit, the call fails but a retry finds no keys
// left. The files rows say deleted and the key derives from the file ID,
// so plan B's retention purge must sweep such objects (plan Deviations).
import { sql } from 'drizzle-orm';
import { z } from 'zod';
import { queryRows } from '@/database/database-contract';
import { removeStoredObjects } from '@/files/files-contract';
import { retrieveSignatureRequest } from '@/requests/read-signature-requests';
import type { SignatureRequestObject } from '@/requests/signature-request-schemas';
import type { IdempotentOutcome } from '@/idempotency/idempotency-contract';
import { runAccountTransaction, type APIContext } from '@/server/api-context';

const keyRowSchema = z.object({ object_key: z.string() });

export async function deleteRequestData(c: APIContext, requestID: string): Promise<IdempotentOutcome<SignatureRequestObject>> {
  const objectKeys = await runAccountTransaction(c, async (tx) =>
    (await queryRows(tx, sql`select object_key from request_delete_data(${requestID})`)).map((row) => keyRowSchema.parse(row).object_key));
  await removeStoredObjects(c.var.deps, objectKeys);
  const body = await retrieveSignatureRequest(c, requestID);
  // Nothing about the request is personal any more, so the saved copy is
  // plain.
  return { body, savedBody: body, sealing: null };
}
