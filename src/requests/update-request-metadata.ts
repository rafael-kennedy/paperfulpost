// POST /v1/signature_requests/{id}/metadata: the one mutable field (plan
// 0006, API). The given keys are merged into the stored metadata and a key
// set to null is removed; the merged object is checked against the same
// limits as at create, sealed again, and its index rows replaced. Changes
// fire no event.
//
// The row is locked before it is read, as request_delete_data locks it, and
// the write also requires data_deleted_at is null: otherwise an update that
// read before a delete_data committed could write the metadata and its
// index HMACs back afterwards (V3-2).
import { and, eq, isNull } from 'drizzle-orm';
import { readAccountProfile } from '@/accounts/accounts-contract';
import { createAppError } from '@/errors/app-error';
import { metadataIndexTable, requestsTable } from '@/requests/requests-schema';
import { retrieveSignatureRequest } from '@/requests/read-signature-requests';
import { toRequestSealing } from '@/requests/serialize-signature-request';
import { openMetadataField } from '@/vault/vault-contract';
import { sealMetadata } from '@/requests/seal-signer-and-metadata';
import { selectRequestRecords } from '@/requests/serialize-signature-request';
import type { SignatureRequestObject } from '@/requests/signature-request-schemas';
import { mergeMetadata } from '@/api-kit/api-schemas';
import type { IdempotentOutcome } from '@/idempotency/idempotency-contract';
import { runAccountTransaction, type AccountScope } from '@/api-kit/api-context';

// What this file reaches besides the database and the clock.
type Scope = AccountScope<'vault'>;

export async function updateRequestMetadata(scope: Scope, requestID: string, changes: Readonly<Record<string, unknown>>): Promise<IdempotentOutcome<SignatureRequestObject>> {
  const deps = scope.deps;
  const key = scope.key;
  const sealing = await runAccountTransaction(scope, async (tx) => {
    await tx.select({ id: requestsTable.id }).from(requestsTable).where(eq(requestsTable.id, requestID)).for('update');
    const record = (await selectRequestRecords(tx, { where: eq(requestsTable.id, requestID) }))[0];
    if (record === undefined) throw createAppError('ERR_NOT_FOUND');
    if (record.dataDeletedAt !== null) throw createAppError('ERR_REQUEST_DATA_DELETED');
    const requestSealing = toRequestSealing(record);
    const merged = mergeMetadata(await openMetadataField(deps.vault, requestSealing, record.metadataSealed), changes);
    const sealed = await sealMetadata(deps.vault, { sealing: requestSealing, indexKey: (await readAccountProfile(tx, key.accountID)).indexKey }, merged);
    const written = await tx.update(requestsTable).set({ metadataSealed: sealed.metadataSealed, updatedAt: deps.clock.now() })
      .where(and(eq(requestsTable.id, requestID), isNull(requestsTable.dataDeletedAt))).returning({ id: requestsTable.id });
    if (written.length === 0) throw createAppError('ERR_REQUEST_DATA_DELETED');
    await tx.delete(metadataIndexTable).where(eq(metadataIndexTable.requestID, requestID));
    if (sealed.metadataHMACs.length > 0) {
      await tx.insert(metadataIndexTable).values(sealed.metadataHMACs.map((entryHMAC) => ({ requestID, accountID: record.accountID, mode: record.mode, entryHMAC })));
    }
    return requestSealing;
  });
  const body = await retrieveSignatureRequest(scope, requestID);
  return { body, savedBody: body, sealing };
}
