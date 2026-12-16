// POST /v1/signature_requests/{id}/metadata: the one mutable field (plan
// 0006, API). The given keys are merged into the stored metadata and a key
// set to null is removed; the merged object is checked against the same
// limits as at create, sealed again, and its index rows replaced. Changes
// fire no event.
import { and, eq } from 'drizzle-orm';
import { readAccountProfile } from '@/accounts/accounts-contract';
import { createAppError, createParamError } from '@/errors/app-error';
import { metadataIndexTable, requestsTable } from '@/requests/requests-schema';
import { retrieveSignatureRequest } from '@/requests/read-signature-requests';
import { openRequestMetadata, toRequestSealing } from '@/requests/requests-contract';
import { sealMetadata } from '@/requests/seal-signer-and-metadata';
import { selectRequestRecords } from '@/requests/serialize-signature-request';
import { metadataSchema, type SignatureRequestObject } from '@/requests/signature-request-schemas';
import type { IdempotentOutcome } from '@/idempotency/idempotency-contract';
import { readAPIKey, runAccountTransaction, type APIContext } from '@/server/api-context';

function mergeMetadata(stored: Readonly<Record<string, unknown>>, changes: Readonly<Record<string, unknown>>): Record<string, unknown> {
  const merged = Object.fromEntries(Object.entries({ ...stored, ...changes }).filter(([, value]) => value !== null));
  if (!metadataSchema.safeParse(merged).success) throw createParamError('ERR_INVALID_REQUEST', 'metadata');
  return merged;
}

export async function updateRequestMetadata(c: APIContext, requestID: string, changes: Readonly<Record<string, unknown>>): Promise<IdempotentOutcome<SignatureRequestObject>> {
  const deps = c.var.deps;
  const key = readAPIKey(c);
  const sealing = await runAccountTransaction(c, async (tx) => {
    const record = (await selectRequestRecords(tx, { where: eq(requestsTable.id, requestID) }))[0];
    if (record === undefined) throw createAppError('ERR_NOT_FOUND');
    if (record.dataDeletedAt !== null) throw createAppError('ERR_REQUEST_DATA_DELETED');
    const requestSealing = toRequestSealing(record);
    const merged = mergeMetadata(await openRequestMetadata(deps.vault, requestSealing, record.metadataSealed), changes);
    const sealed = await sealMetadata(deps.vault, { sealing: requestSealing, indexKey: (await readAccountProfile(tx, key.accountID)).indexKey }, merged);
    await tx.update(requestsTable).set({ metadataSealed: sealed.metadataSealed, updatedAt: deps.clock.now() }).where(eq(requestsTable.id, requestID));
    await tx.delete(metadataIndexTable).where(and(eq(metadataIndexTable.requestID, requestID)));
    if (sealed.metadataHMACs.length > 0) {
      await tx.insert(metadataIndexTable).values(sealed.metadataHMACs.map((entryHMAC) => ({ requestID, accountID: record.accountID, mode: record.mode, entryHMAC })));
    }
    return requestSealing;
  });
  const body = await retrieveSignatureRequest(c, requestID);
  return { body, savedBody: body, sealing };
}
