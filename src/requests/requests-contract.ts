// What other features need from a signature request: the sealing context
// its personal data, metadata and every stored copy are sealed under, and the one status transition.
import { eq, inArray, sql } from 'drizzle-orm';
import { z } from 'zod';
import { refundChargesSettlingOn, refundOpenCharges, settleCharges } from '@/billing/billing-contract';
import { queryRows, type AppTransaction } from '@/database/database-contract';
import { putDeadlineMarker } from '@/deadlines/deadlines-contract';
import { computeHMAC } from '@/crypto/crypto-contract';
import { createAppError } from '@/errors/app-error';
import { recordEvent, type EventDeps, type RecordedEvent } from '@/events/events-contract';
import { API_VERSION, type EventType } from '@/events/events-shared';
import { requestsTable } from '@/requests/requests-schema';
import { readStatusDetails, REQUEST_STATUSES, type RequestOutcome, type RequestStatus } from '@/requests/requests-shared';
import { readRequestChildren, selectRequestRecords, serializeSignatureRequest, toRequestSealing } from '@/requests/serialize-signature-request';
import type { SignatureRequestObject } from '@/requests/signature-request-schemas';
import type { SealingContext, VaultClient } from '@/vault/vault-contract';


const modeSchema = z.enum(['test', 'live']);

// Page codes and hints are stored only as these keyed HMACs. The intake
// computes the same from what it decodes or what is typed, so the form lives
// here, once.
export async function hashPageCode(pepper: string, code: string): Promise<string> {
  return computeHMAC(pepper, code);
}

// A hint is the code's first 8 characters, bound to its page number.
export async function hashPageHint(pepper: string, hint: { readonly hint: string; readonly page: number }): Promise<string> {
  return computeHMAC(pepper, `${hint.hint}:${String(hint.page)}`);
}

// The sealing context of each listed request this key can see.
export async function readRequestSealings(tx: AppTransaction, requestIDs: readonly string[]): Promise<ReadonlyMap<string, SealingContext>> {
  if (requestIDs.length === 0) return new Map();
  const rows = await tx.select({
    id: requestsTable.id, accountID: requestsTable.accountID, mode: requestsTable.mode,
    dataKeyWrapped: requestsTable.dataKeyWrapped, keyVersion: requestsTable.keyVersion,
  }).from(requestsTable).where(inArray(requestsTable.id, [...requestIDs]));
  return new Map(rows.map((row) => [row.id, toRequestSealing({ ...row, mode: modeSchema.parse(row.mode) })]));
}

export async function readRequestSealing(tx: AppTransaction, requestID: string): Promise<SealingContext | null> {
  return (await readRequestSealings(tx, [requestID])).get(requestID) ?? null;
}

// The one transition of a request's public status. The test helper advance
// calls it for each step it walks, cancel for a cancel, the dev intake for a
// return, and staff and mail work will call it for theirs, so a test request
// moves exactly as a live one: the same row change, custody entry, charge
// change and event.
type TransitionSource = 'caller' | 'test_helper' | 'intake' | 'staff' | 'mail' | 'deadline' | 'close';

export type RequestStep = {
  readonly requestID: string;
  readonly status: RequestStatus;
  readonly statusDetail: string | null;
  readonly outcome: RequestOutcome | null;
  readonly source: TransitionSource;
  // Set on the step to completed: the returned scan.
  readonly resultScanFileID?: string;
  // More custody detail from the real path (match_method).
  readonly custody?: Readonly<Record<string, string>>;
};

export type TransitionDeps = EventDeps;

const EVENT_FOR_STATUS: Readonly<Record<RequestStatus, EventType>> = {
  awaiting_signer: 'signature_request.updated',
  processing: 'signature_request.updated',
  requires_action: 'signature_request.requires_action',
  completed: 'signature_request.completed',
  canceled: 'signature_request.canceled',
  expired: 'signature_request.expired',
};

const TERMINAL: readonly RequestStatus[] = ['completed', 'canceled', 'expired'];

// The status changes the lifecycle allows.
// Within awaiting_signer and processing, the detail only moves forward.
const NEXT_STATUSES: Readonly<Record<RequestStatus, readonly RequestStatus[]>> = {
  awaiting_signer: ['awaiting_signer', 'processing', 'requires_action', 'canceled', 'expired'],
  processing: ['processing', 'requires_action', 'completed'],
  requires_action: ['processing', 'requires_action', 'completed', 'canceled', 'expired'],
  completed: [],
  canceled: [],
  expired: [],
};

function detailIndex(status: RequestStatus, detail: string | null): number {
  return readStatusDetails(status).indexOf(detail ?? '');
}

function isAllowedStep(from: { readonly status: RequestStatus; readonly statusDetail: string | null }, to: Pick<RequestStep, 'status' | 'statusDetail' | 'outcome'>): boolean {
  if (!NEXT_STATUSES[from.status].includes(to.status)) return false;
  if ((to.status === 'completed') !== (to.outcome !== null)) return false;
  const details = readStatusDetails(to.status);
  if (details.length === 0 ? to.statusDetail !== null : !details.includes(to.statusDetail ?? '')) return false;
  if (from.status !== to.status) return true;
  if (from.status === 'requires_action') return from.statusDetail !== to.statusDetail;
  return detailIndex(to.status, to.statusDetail) > detailIndex(from.status, from.statusDetail);
}

const lockedSchema = z.object({ status: z.enum(REQUEST_STATUSES), statusDetail: z.string().nullable() });

function rowChange(step: RequestStep, now: Date) {
  const closes = TERMINAL.includes(step.status);
  return {
    status: step.status, statusDetail: step.statusDetail, outcome: step.outcome, updatedAt: now,
    ...(step.status === 'processing' && step.statusDetail === 'received' ? { receivedAt: now } : {}),
    ...(step.status === 'completed' ? { completedAt: now } : {}),
    ...(step.status === 'canceled' ? { canceledAt: now } : {}),
    ...(step.resultScanFileID === undefined ? {} : { resultScanFileID: step.resultScanFileID }),
    // A closed request's links are revoked as cancel revokes them, on top
    // of the status check every link resolver makes.
    ...(closes ? { signerTokenHMAC: null, signerLinkHMAC: null, pdfTokenHMAC: null } : {}),
  };
}

// An end the caller caused or accepted keeps the creation fee: expiry,
// and a cancel by the caller or by an account close. A lob_failure or
// by_staff cancel is ours, so the fee comes back. A staff cancel made
// because the caller asked is recorded by_caller.
function isCallerEnd(step: RequestStep): boolean {
  if (step.status === 'expired') return true;
  return step.status === 'canceled' && (step.statusDetail === 'by_caller' || step.statusDetail === 'account_closed');
}

// What each transition does to the request's charges:
// - the letter in the mail: settle the letter's lines;
// - first return received, and completed (which need not pass received):
//   settle the letter's lines (a return proves the letter went out), the
//   pages line and the creation fee;
// - every canceled and every expired: settle the fee on a caller end,
//   then refund every line still refundable, so nothing not done is kept.
// Attestation settles on the attester's path before its step to completed;
// any other completed refunds it, since it can no longer be done. Hold
// settles on the custodian's own event. Cancel is allowed
// only before a return or from requires_action, where lines settled at
// receipt stay settled.
async function applyCharges(tx: AppTransaction, step: RequestStep): Promise<void> {
  const { requestID } = step;
  if (step.status === 'awaiting_signer' && step.statusDetail === 'in_mail') await settleCharges(tx, requestID, 'lob_accepted');
  if ((step.status === 'processing' && step.statusDetail === 'received') || step.status === 'completed') {
    await settleCharges(tx, requestID, 'lob_accepted');
    await settleCharges(tx, requestID, 'first_return_received');
    await settleCharges(tx, requestID, 'caller_end');
  }
  if (step.status === 'completed') await refundChargesSettlingOn(tx, requestID, 'attestation_done');
  if (step.status !== 'canceled' && step.status !== 'expired') return;
  if (isCallerEnd(step)) await settleCharges(tx, requestID, 'caller_end');
  await refundOpenCharges(tx, requestID);
}

// The request as the API shows it now, without links: every event's
// snapshot, sealed by recordEvent under the request's key.
export async function readRequestSnapshot(tx: AppTransaction, vault: VaultClient, requestID: string): Promise<{ readonly sealing: SealingContext; readonly snapshot: SignatureRequestObject }> {
  const record = (await selectRequestRecords(tx, { where: eq(requestsTable.id, requestID) }))[0];
  if (record === undefined) throw createAppError('ERR_NOT_FOUND');
  const snapshot = await serializeSignatureRequest(vault, record, { children: await readRequestChildren(tx, [requestID]), links: null });
  return { sealing: toRequestSealing(record), snapshot };
}

const retentionDueSchema = z.object({ due: z.coerce.date().nullable() });

// A request that ends starts its retention clocks (the deadlines pass
// deletes its data 90 days on, at once for a closed account), so it puts
// the marker for the first of them before its transaction commits.
async function putRetentionMarker(tx: AppTransaction, deps: TransitionDeps, requestID: string): Promise<void> {
  const [row] = await queryRows(tx, sql`select retention_request_next_due(${requestID}) as due`);
  const { due } = retentionDueSchema.parse(row);
  if (due !== null) await putDeadlineMarker(deps.deadlines, { dueAt: due, granularity: 'hour' }, deps.clock.now());
}

// One step, inside the caller's transaction, under the caller's key
// (RLS holds it to that key's account and mode). Throws
// ERR_TRANSITION_INVALID when the lifecycle does not allow it, and
// ERR_NOT_FOUND for a request the key cannot see.
export async function transitionSignatureRequest(tx: AppTransaction, deps: TransitionDeps, step: RequestStep): Promise<RecordedEvent> {
  const { requestID } = step;
  const locked = (await tx.select({ status: requestsTable.status, statusDetail: requestsTable.statusDetail }).from(requestsTable)
    .where(eq(requestsTable.id, requestID)).for('update'))[0];
  if (locked === undefined) throw createAppError('ERR_NOT_FOUND');
  const from = lockedSchema.parse(locked);
  if (!isAllowedStep(from, step)) throw createAppError('ERR_TRANSITION_INVALID');
  await tx.update(requestsTable).set(rowChange(step, deps.clock.now())).where(eq(requestsTable.id, requestID));
  await applyCharges(tx, step);
  const custody = { ...step.custody, source: step.source, status: step.status, status_detail: step.statusDetail, outcome: step.outcome };
  await tx.execute(sql`select custody_append(${requestID}, 'status.changed', ${JSON.stringify(custody)}::jsonb)`);
  if (TERMINAL.includes(step.status)) await putRetentionMarker(tx, deps, requestID);
  const { sealing, snapshot } = await readRequestSnapshot(tx, deps.vault, requestID);
  return recordEvent(tx, deps, {
    type: EVENT_FOR_STATUS[step.status], owner: sealing, objectID: requestID, apiVersion: API_VERSION, request: { sealing, snapshot },
  });
}

// signature_request.corrected: a staff correction changed a field result
// or the request's status. Its snapshot carries the corrected values. Runs
// in the correcting transaction, under the role bound to the request.
export async function recordCorrectedEvent(tx: AppTransaction, deps: TransitionDeps, requestID: string): Promise<RecordedEvent> {
  const { sealing, snapshot } = await readRequestSnapshot(tx, deps.vault, requestID);
  return recordEvent(tx, deps, { type: 'signature_request.corrected', owner: sealing, objectID: requestID, apiVersion: API_VERSION, request: { sealing, snapshot } });
}
