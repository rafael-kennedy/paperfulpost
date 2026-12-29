// POST /v1/test_helpers/signature_requests/{id}/advance (api.md, Test
// mode). Walks a test request to any later public
// status and outcome through the shared transition, one step at a time, in
// one transaction, so it writes the custody entries, charge changes,
// events and outbox rows the real path will. Reaching completed fills
// result with a synthetic scan file_ and, for a traceability account, a
// receipt signed with the test key (a test request has no paper, so
// completed is final). Live keys get 404 (the route does
// not exist in live mode), and a test key never sees a live request.
import { eq, sql } from 'drizzle-orm';
import { z } from 'zod';
import { createAppError } from '@/errors/app-error';
import { insertStoredFile, removeStoredObjects, sealAndStoreScan, type StoredFile } from '@/files/files-contract';
import { buildFixtureScan } from '@/requests/build-fixture-scan';
import { planAdvanceWalk, type WalkStep, type WalkTarget } from '@/requests/plan-advance-walk';
import { retrieveSignatureRequest } from '@/requests/read-signature-requests';
import { requestsTable } from '@/requests/requests-schema';
import { isMailedDelivery, REQUEST_STATUSES } from '@/requests/requests-shared';
import { toRequestSealing } from '@/requests/serialize-signature-request';
import { transitionSignatureRequest, type TransitionDeps } from '@/requests/requests-contract';
import type { SignatureRequestObject } from '@/requests/signature-request-schemas';
import type { RecordedEvent } from '@/events/events-contract';
import type { AppTransaction } from '@/database/database-contract';
import { runAccountTransaction, type AccountScope } from '@/api-kit/api-context';
import { enqueueOutboxRows } from '@/webhooks/webhooks-contract';
import { openJSONField, type VaultClient } from '@/vault/vault-contract';
import { issueReceipt } from '@/receipts/receipts-contract';

// What this file reaches besides the database and the clock.
type Scope = AccountScope<keyof TransitionDeps | 'blobs' | 'queue'>;

// Magic test address: created normally, undeliverable once mailed.
// 00000 is refused at create (seal-signer-and-metadata.ts).
const UNDELIVERABLE_WHEN_MAILED_POSTAL_CODE = '00001';

const lockedSchema = z.object({
  status: z.enum(REQUEST_STATUSES), statusDetail: z.string().nullable(), delivery: z.string(), mode: z.enum(['test', 'live']),
  id: z.string(), accountID: z.string(), dataKeyWrapped: z.string(), keyVersion: z.number().int(), signerAddressSealed: z.string().nullable(),
});

// As create seals it: [line1, line2, city, state, postal_code].
const addressSchema = z.tuple([z.string(), z.string(), z.string(), z.string(), z.string()]);

// The signer address is sealed; only a test request's is opened, and only
// to read its postal code.
async function isMagicUndeliverable(vault: VaultClient, row: z.infer<typeof lockedSchema>): Promise<boolean> {
  if (row.signerAddressSealed === null || !isMailedDelivery(row.delivery)) return false;
  const raw = await openJSONField(vault, toRequestSealing(row), { name: 'signer_address', sealed: row.signerAddressSealed });
  const parsed = addressSchema.safeParse(raw);
  return parsed.success && parsed.data[4] === UNDELIVERABLE_WHEN_MAILED_POSTAL_CODE;
}

type Advance = { readonly requestID: string; readonly target: WalkTarget };

async function planWalk(scope: Scope, tx: AppTransaction, advance: Advance): Promise<WalkStep[]> {
  const { requestID, target } = advance;
  const found = (await tx.select({
    status: requestsTable.status, statusDetail: requestsTable.statusDetail, delivery: requestsTable.delivery, mode: requestsTable.mode,
    id: requestsTable.id, accountID: requestsTable.accountID, dataKeyWrapped: requestsTable.dataKeyWrapped, keyVersion: requestsTable.keyVersion,
    signerAddressSealed: requestsTable.signerAddressSealed,
  }).from(requestsTable).where(eq(requestsTable.id, requestID)).for('update'))[0];
  if (found === undefined) throw createAppError('ERR_NOT_FOUND');
  const row = lockedSchema.parse(found);
  if (row.mode !== 'test') throw createAppError('ERR_NOT_FOUND');
  const facts = { mailed: isMailedDelivery(row.delivery), undeliverable: await isMagicUndeliverable(scope.deps.vault, row) };
  const steps = planAdvanceWalk(row, target, facts);
  if (steps === null) throw createAppError('ERR_TRANSITION_INVALID');
  return steps;
}

type Walked = { readonly recorded: readonly RecordedEvent[]; readonly usedScan: boolean };

async function runWalk(scope: Scope, advance: Advance, scan: StoredFile | null): Promise<Walked> {
  const { requestID } = advance;
  const deps = scope.deps;
  const key = scope.principal;
  return runAccountTransaction(scope, async (tx) => {
    const steps = await planWalk(scope, tx, advance);
    const usedScan = scan !== null && steps.some((step) => step.status === 'completed');
    if (usedScan) await insertStoredFile(tx, scan, { accountID: key.accountID, mode: key.mode, now: deps.clock.now() });
    const recorded: RecordedEvent[] = [];
    for (const step of steps) {
      const resultScan = step.status === 'completed' && usedScan ? { resultScanFileID: scan.fileID } : {};
      recorded.push(await transitionSignatureRequest(tx, deps, { ...step, requestID, source: 'test_helper', ...resultScan }));
    }
    // A test request has no paper, so completed is final: it closes, and
    // its receipt is built.
    if (steps.some((step) => step.status === 'completed')) {
      await tx.execute(sql`select request_close_without_paper(${requestID})`);
      await issueReceipt(tx, deps.vault, { requestID, mode: key.mode });
    }
    return { recorded, usedScan };
  });
}

export async function advanceSignatureRequest(scope: Scope, requestID: string, target: WalkTarget): Promise<SignatureRequestObject> {
  const deps = scope.deps;
  const key = scope.principal;
  if (key.mode !== 'test') throw createAppError('ERR_ROUTE_NOT_FOUND');
  // The scan is sealed and stored before the transaction, as an upload is,
  // and removed if the walk does not commit or does not use it.
  const scan = target.status === 'completed' ? await sealAndStoreScan(deps, key, await buildFixtureScan()) : null;
  let walked: Walked;
  try {
    walked = await runWalk(scope, { requestID, target }, scan);
  } catch (error) {
    if (scan !== null) await removeStoredObjects(deps, [scan.objectKey]);
    throw error;
  }
  // The magic undeliverable address stops a walk to completed in the mail.
  if (scan !== null && !walked.usedScan) await removeStoredObjects(deps, [scan.objectKey]);
  await enqueueOutboxRows(deps.queue, walked.recorded.map((event) => event.outboxID));
  return retrieveSignatureRequest(scope, requestID);
}
