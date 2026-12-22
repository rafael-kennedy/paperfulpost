// The send_letter task: one mailed request's letter to the mail provider,
// as pfp_provider, from the pfp-tasks queue. Every outcome is decided by
// the provider's answer:
// - accepted: the letter ID goes on the request and its letter lines
//   settle. A test letter moves to in_mail at once, since Lob sends no
//   tracking events in test; a live one waits for letter.mailed.
// - rejected (a 4xx no retry can change): canceled / lob_failure, which
//   refunds every line, and a live letter's slot is given back.
// - credentials_refused: the operator is alerted and the task retried.
// - anything else throws, and the queue retries it with the same
//   idempotency key, so Lob returns the first letter instead of printing a
//   second. Past Lob's 24-hour key window, the letter is looked up by the
//   request ID in its metadata first.
import { sql } from 'drizzle-orm';
import { z } from 'zod';
import { MODES, type Mode } from '@/accounts/accounts-shared';
import { settleCharges } from '@/billing/billing-contract';
import type { BlobStore } from '@/blobs/blobs-contract';
import { concatBytes, readStreamBytes } from '@/bytes/bytes-contract';
import { DAY, HOUR } from '@/clock/clock-contract';
import { queryRows, runInTransaction, type AppDatabase, type AppTransaction } from '@/database/database-contract';
import { createAppError } from '@/errors/app-error';
import { putDeadlineMarker } from '@/deadlines/deadlines-contract';
import type { EventDeps } from '@/events/events-contract';
import { openOriginalPDF, openStampedPDF } from '@/files/files-contract';
import type { MailProvider, OutboundLetter, PostalAddress } from '@/mail/mail-contract';
import type { AlertIDs } from '@/ops-alerts/ops-alerts-contract';
import { ALERT_LOB_CREDENTIALS, type AlertCode } from '@/ops-alerts/ops-alerts-shared';
import { transitionSignatureRequest } from '@/requests/requests-contract';
import { MIN_EXPIRES_IN_DAYS, REQUEST_STATUSES } from '@/requests/requests-shared';
import { openJSONField, type SealingContext } from '@/vault/vault-contract';
import { enqueueOutboxRows, type WebhookQueue } from '@/webhooks/webhooks-contract';

export type SendLetterDeps = EventDeps & {
  // As pfp_provider.
  readonly providerDatabase: AppDatabase;
  readonly blobs: BlobStore;
  readonly mail: MailProvider;
  readonly queue: WebhookQueue;
  readonly alertOperator: (code: AlertCode, ids: AlertIDs) => Promise<unknown>;
};

// Lob keeps an idempotency key for 24 hours from the first post, which
// comes after the request was created. An hour short of that leaves room
// for clock skew.
const IDEMPOTENCY_WINDOW_MS = 23 * HOUR;

const boundSchema = z.object({
  account_id: z.string(), mode: z.enum(MODES), status: z.enum(REQUEST_STATUSES), status_detail: z.string().nullable(), delivery: z.string(),
  mail_tracking_id: z.string().nullable(), created_at: z.coerce.date(), data_key_wrapped: z.string(), key_version: z.number().int(),
  stamped_object_key: z.string().nullable(), stamped_layout: z.enum(['whole', 'incremental']),
  signer_name_sealed: z.string().nullable(), signer_address_sealed: z.string().nullable(),
  file_id: z.string().nullable(), file_object_key: z.string().nullable(), file_data_key_wrapped: z.string().nullable(), file_key_version: z.number().int().nullable(),
});
type BoundRequest = z.infer<typeof boundSchema>;

// Locks and binds the request for this transaction's policies; null when
// it is not a mailed request.
export async function bindLobRequest(tx: AppTransaction, request: { readonly requestID: string; readonly mode: Mode | null }): Promise<BoundRequest | null> {
  const rows = await queryRows(tx, sql`select * from lob_request_bind(${request.requestID}, ${request.mode})`);
  return rows.length === 0 ? null : boundSchema.parse(rows[0]);
}

function isAwaitingLetter(request: BoundRequest): boolean {
  return request.status === 'awaiting_signer' && request.status_detail === 'printing' && request.mail_tracking_id === null;
}

function toSealing(requestID: string, request: BoundRequest): SealingContext {
  return { accountID: request.account_id, mode: request.mode, subjectID: requestID, dataKeyWrapped: request.data_key_wrapped, keyVersion: request.key_version };
}

// The sealed address opens as [line1, line2, city, state, postal_code].
const sealedAddressSchema = z.tuple([z.string(), z.string(), z.string(), z.string(), z.string()]);

async function openAddressee(deps: SendLetterDeps, sealing: SealingContext, request: BoundRequest): Promise<PostalAddress> {
  if (request.signer_name_sealed === null || request.signer_address_sealed === null) throw createAppError('ERR_INTERNAL');
  const opened = await deps.vault.openFields(sealing, { signer_name: request.signer_name_sealed });
  const [line1, line2, city, state, postalCode] = sealedAddressSchema.parse(
    await openJSONField(deps.vault, sealing, { name: 'signer_address', sealed: request.signer_address_sealed }));
  const name = z.string().min(1).parse(opened['signer_name']);
  return { name, line1, ...(line2 === '' ? {} : { line2 }), city, state, postal_code: postalCode };
}

// The whole stamped PDF, as the files Worker serves it: for an incremental
// request, the file's original followed by the stamped tail.
async function loadLetterBytes(deps: SendLetterDeps, sealing: SealingContext, request: BoundRequest): Promise<Uint8Array> {
  if (request.stamped_object_key === null) throw createAppError('ERR_INTERNAL');
  const stamped = await readStreamBytes(await openStampedPDF(deps, sealing, request.stamped_object_key));
  if (request.stamped_layout === 'whole') return stamped;
  const { file_id: fileID, file_object_key: objectKey, file_data_key_wrapped: dataKeyWrapped, file_key_version: keyVersion } = request;
  if (fileID === null || objectKey === null || dataKeyWrapped === null || keyVersion === null) throw createAppError('ERR_INTERNAL');
  const original = await readStreamBytes(await openOriginalPDF(deps, { ...sealing, subjectID: fileID, dataKeyWrapped, keyVersion }, objectKey));
  return concatBytes([original, stamped]);
}

async function buildLetter(deps: SendLetterDeps, requestID: string, request: BoundRequest): Promise<OutboundLetter> {
  const sealing = toSealing(requestID, request);
  return {
    sealing, to: await openAddressee(deps, sealing, request), bytes: await loadLetterBytes(deps, sealing, request),
    returnEnvelope: request.delivery === 'mail_with_return_envelope',
  };
}

type MailAnswer = Awaited<ReturnType<MailProvider['sendLetter']>>;

async function postLetter(deps: SendLetterDeps, letter: OutboundLetter, createdAt: Date): Promise<MailAnswer> {
  const { subjectID: requestID, mode } = letter.sealing;
  if (deps.clock.now().getTime() - createdAt.getTime() >= IDEMPOTENCY_WINDOW_MS) {
    const found = await deps.mail.findLetter({ requestID, mode });
    if (found.kind === 'found') return { kind: 'accepted', trackingID: found.trackingID, objectKey: null };
    if (found.kind === 'credentials_refused') return found;
  }
  return deps.mail.sendLetter(letter);
}

type Accepted = Extract<MailAnswer, { kind: 'accepted' }>;

type Recording = { readonly tx: AppTransaction; readonly deps: SendLetterDeps; readonly requestID: string };

async function appendLetterAccepted(recording: Recording, trackingID: string): Promise<string[]> {
  await recording.tx.execute(sql`select custody_append(${recording.requestID}, 'letter.accepted', ${JSON.stringify({ tracking_id: trackingID })}::jsonb)`);
  return [];
}

// The expiry pass skips a request while its letter is in flight. One
// recorded after the shortest expiry (a dead letter re-driven late) may
// be past its expires_at, so the next hourly pass is woken for it.
async function wakeSkippedExpiry(deps: SendLetterDeps, createdAt: Date): Promise<void> {
  const now = deps.clock.now();
  if (now.getTime() - createdAt.getTime() >= MIN_EXPIRES_IN_DAYS * DAY) await putDeadlineMarker(deps.deadlines, { dueAt: now, granularity: 'hour' }, now);
}

// Records the letter, unless the request already holds another (a second
// fake send) or has left printing (a cancel while the letter was posted,
// whose lines are already refunded).
async function recordAccepted(recording: Recording, accepted: Accepted): Promise<string[]> {
  const { tx, deps, requestID } = recording;
  const request = await bindLobRequest(tx, { requestID, mode: null });
  if (request === null) return [];
  const rows = await queryRows(tx, sql`select lob_letter_accepted(${accepted.trackingID}, ${accepted.objectKey}) as recorded`);
  if (!z.object({ recorded: z.boolean() }).parse(rows[0]).recorded) return [];
  if (request.status !== 'awaiting_signer' || request.status_detail !== 'printing') return appendLetterAccepted(recording, accepted.trackingID);
  await settleCharges(tx, requestID, 'lob_accepted');
  await wakeSkippedExpiry(deps, request.created_at);
  if (request.mode === 'live') return appendLetterAccepted(recording, accepted.trackingID);
  const recorded = await transitionSignatureRequest(tx, deps, {
    requestID, status: 'awaiting_signer', statusDetail: 'in_mail', outcome: null, source: 'mail', custody: { tracking_id: accepted.trackingID },
  });
  return [recorded.outboxID];
}

async function recordRejected(recording: Recording, httpStatus: number): Promise<string[]> {
  const { tx, deps, requestID } = recording;
  const request = await bindLobRequest(tx, { requestID, mode: null });
  if (request === null || !isAwaitingLetter(request)) return [];
  const recorded = await transitionSignatureRequest(tx, deps, {
    requestID, status: 'canceled', statusDetail: 'lob_failure', outcome: null, source: 'mail', custody: { http_status: String(httpStatus) },
  });
  await tx.execute(sql`select lob_letter_slot_return()`);
  return [recorded.outboxID];
}

async function runProviderTransaction<T>(deps: SendLetterDeps, work: (tx: AppTransaction) => Promise<T>): Promise<T> {
  return runInTransaction(deps.providerDatabase, { role: 'pfp_provider', apiKeyHMAC: null, clockOverride: deps.clock.override() }, work);
}

export async function runSendLetterTask(deps: SendLetterDeps, task: { readonly taskID: string; readonly requestID: string }): Promise<void> {
  const { requestID } = task;
  const request = await runProviderTransaction(deps, async (tx) => {
    await tx.execute(sql`select task_mark_dispatched(${task.taskID}::uuid)`);
    return bindLobRequest(tx, { requestID, mode: null });
  });
  if (request === null || !isAwaitingLetter(request)) return;
  const answer = await postLetter(deps, await buildLetter(deps, requestID, request), request.created_at);
  if (answer.kind === 'credentials_refused') {
    await deps.alertOperator(ALERT_LOB_CREDENTIALS, { request: requestID });
    throw createAppError('ERR_CONFIG_INVALID');
  }
  const outboxIDs = await runProviderTransaction(deps, async (tx) => (answer.kind === 'accepted'
    ? recordAccepted({ tx, deps, requestID }, answer)
    : recordRejected({ tx, deps, requestID }, answer.httpStatus)));
  await enqueueOutboxRows(deps.queue, outboxIDs);
}
