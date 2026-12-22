// What follows a change to a request's paper, in the staff transaction
// that made it, with the request bound (by the intake claim or through its
// original): original.disposed when the paper was filed for a hold,
// destroyed or released; on the request's close, the hold line settled and
// the receipt built; otherwise an addendum for the new custody entries of a
// request that already has its receipt.
import { settleCharges } from '@/billing/billing-contract';
import type { AppTransaction } from '@/database/database-contract';
import { recordEvent, type RecordedEvent } from '@/events/events-contract';
import { API_VERSION } from '@/events/events-shared';
import { issueReceipt, signReceiptAddendum } from '@/receipts/receipts-contract';
import { createAppError } from '@/errors/app-error';
import { readRequestSealing, readRequestSnapshot, type TransitionDeps } from '@/requests/requests-contract';

export type OriginalChange = { readonly requestID: string; readonly disposed: boolean; readonly closed: boolean };

export async function finishOriginalChange(tx: AppTransaction, deps: TransitionDeps, change: OriginalChange): Promise<RecordedEvent | null> {
  const { requestID } = change;
  const sealing = await readRequestSealing(tx, requestID);
  if (sealing === null) throw createAppError('ERR_NOT_FOUND');
  const owner = { requestID, mode: sealing.mode, actingAs: 'staff' } as const;
  if (change.closed) {
    await settleCharges(tx, requestID, 'hold_filed');
    await issueReceipt(tx, deps.vault, owner);
  } else {
    await signReceiptAddendum(tx, deps.vault, owner);
  }
  if (!change.disposed) return null;
  const request = await readRequestSnapshot(tx, deps.vault, requestID);
  return recordEvent(tx, deps, { type: 'original.disposed', owner: request.sealing, objectID: requestID, apiVersion: API_VERSION, request });
}
