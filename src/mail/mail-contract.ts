// Outbound mail. One door for sending a request's letter (the stamped PDF,
// which opens with its cover sheet), for checking an address before we pay
// to mail it, and for Lob's tracking events.
//
// Lob is the real provider, over fetch with no SDK; every Lob answer is
// validated here. Test-mode letters locally and in CI go
// to the fake provider, which sends nothing: it keeps the letter it would
// have sent, sealed under the request key as kind letter and bound to its
// object key, and answers with a fake tracking ID. Stored letters are read
// only by the dev intake Worker, and delete_data removes them with the
// request's other objects.
import { sql } from 'drizzle-orm';
import { z } from 'zod';
import type { Mode } from '@/accounts/accounts-shared';
import type { SpendSlot } from '@/billing/billing-contract';
import type { BlobStore } from '@/blobs/blobs-contract';
import { createPublicID } from '@/crypto/crypto-contract';
import { queryRows, type AppTransaction } from '@/database/database-contract';
import { createAppError, createParamError } from '@/errors/app-error';
import { logEvent, METRIC_OUTBOUND_REFUSED } from '@/logging/logging-contract';
import type { AlertIDs } from '@/ops-alerts/ops-alerts-contract';
import { ALERT_VERIFICATION_BUDGET, type AlertCode } from '@/ops-alerts/ops-alerts-shared';
import { openBytes, sealBytes, type SealingContext, type VaultClient } from '@/vault/vault-contract';

export type PostalAddress = {
  readonly name: string;
  readonly line1: string;
  readonly line2?: string | undefined;
  readonly city: string;
  readonly state: string;
  readonly postal_code: string;
};

// sealing names the request (subjectID), its account and its mode.
export type OutboundLetter = {
  readonly sealing: SealingContext;
  readonly bytes: Uint8Array;
  readonly to: PostalAddress;
  readonly returnEnvelope: boolean;
};

// accepted: the provider has the letter. objectKey is the stored copy, for
// the fake provider only.
// rejected: a 4xx that retrying cannot change.
// credentials_refused: our key is wrong or disabled; retry and alert.
// Anything that may succeed later (408, 409, 429, 5xx, a timeout) throws.
type SendOutcome =
  | { readonly kind: 'accepted'; readonly trackingID: string; readonly objectKey: string | null }
  | { readonly kind: 'rejected'; readonly httpStatus: number }
  | { readonly kind: 'credentials_refused'; readonly httpStatus: number };

type FindOutcome =
  | { readonly kind: 'found'; readonly trackingID: string }
  | { readonly kind: 'none' }
  | { readonly kind: 'credentials_refused'; readonly httpStatus: number };

export type MailProvider = {
  // Safe to repeat for a day: the request ID is the idempotency key, so a
  // retry gets the first letter back instead of printing a second one.
  readonly sendLetter: (letter: OutboundLetter) => Promise<SendOutcome>;
  // The letter already sent for a request, for a retry after the
  // idempotency key has expired.
  readonly findLetter: (request: { readonly requestID: string; readonly mode: Mode }) => Promise<FindOutcome>;
  // Removes a stored copy, if the caller could not record the send.
  readonly removeLetter: (objectKey: string) => Promise<void>;
};

type MailDeps = { readonly vault: VaultClient; readonly blobs: BlobStore };

function letterObjectKey(sealing: SealingContext): string {
  return `documents/${sealing.mode}/${sealing.accountID}/${sealing.subjectID}/letter`;
}

export function createFakeMailProvider(deps: MailDeps): MailProvider {
  return {
    sendLetter: async ({ sealing, bytes }) => {
      if (sealing.mode !== 'test') throw createAppError('ERR_LIVE_MODE_UNAVAILABLE');
      const objectKey = letterObjectKey(sealing);
      const sealed = await sealBytes(deps.vault, { ...sealing, document: { kind: 'letter', objectID: objectKey } }, bytes);
      await deps.blobs.put(objectKey, sealed, 'application/octet-stream');
      return { kind: 'accepted', objectKey, trackingID: createPublicID('trk_test') };
    },
    findLetter: async () => ({ kind: 'none' }),
    removeLetter: async (objectKey) => deps.blobs.remove(objectKey),
  };
}

// A stored letter's PDF, opened through the vault (the dev intake's
// letters page). The vault refuses one sealed for another request or key.
export async function openLetter(deps: MailDeps, sealing: SealingContext, objectKey: string): Promise<Uint8Array> {
  const stored = await deps.blobs.get(objectKey);
  if (stored === null) throw createAppError('ERR_NOT_FOUND');
  return openBytes(deps.vault, { ...sealing, document: { kind: 'letter', objectID: objectKey } }, stored.bytes);
}

const LOB_API_ORIGIN = 'https://api.lob.com';
const LOB_TIMEOUT_MS = 30_000;
const RETRYABLE_STATUSES = new Set([408, 409, 429]);

type Fetcher = (request: Request) => Promise<Response>;

type LobCall = { readonly apiKey: string; readonly path: string; readonly init: RequestInit };

async function callLob(fetcher: Fetcher, call: LobCall): Promise<Response> {
  const headers = new Headers(call.init.headers);
  headers.set('authorization', `Basic ${btoa(`${call.apiKey}:`)}`);
  try {
    return await fetcher(new Request(`${LOB_API_ORIGIN}${call.path}`, { ...call.init, headers, signal: AbortSignal.timeout(LOB_TIMEOUT_MS) }));
  } catch (error) {
    throw createAppError('ERR_INTERNAL', error);
  }
}

function isRefusedKey(status: number): boolean {
  return status === 401 || status === 403;
}

const letterSchema = z.object({ id: z.string().startsWith('ltr_'), deleted: z.boolean().optional() });
const letterListSchema = z.object({ data: z.array(letterSchema) });

async function readSendOutcome(response: Response): Promise<SendOutcome> {
  if (response.ok) return { kind: 'accepted', trackingID: letterSchema.parse(await response.json()).id, objectKey: null };
  const httpStatus = response.status;
  if (isRefusedKey(httpStatus)) return { kind: 'credentials_refused', httpStatus };
  if (httpStatus >= 400 && httpStatus < 500 && !RETRYABLE_STATUSES.has(httpStatus)) return { kind: 'rejected', httpStatus };
  throw createAppError('ERR_INTERNAL');
}

// The body of POST /v1/letters. The PDF goes as a multipart file, never a
// URL, so no link to a document leaves us. Field names follow Lob's
// OpenAPI spec (github.com/lob/lob-openapi); nested objects are sent as
// name[key].

// The stamped PDF opens with our cover sheet, which the signer tears off to
// show our address in the return envelope's window. Lob does not count the
// address page it inserts, so the cover sheet is its page 1.
const COVER_SHEET_PAGE = 1;
// Lob prints name and company on two lines of at most this many characters.
const NAME_LINE_LENGTH = 40;

// A name too long for one line continues on the company line, broken at a
// space where there is one; past two lines it is cut.
function splitName(name: string): readonly [string, string] {
  if (name.length <= NAME_LINE_LENGTH) return [name, ''];
  const space = name.lastIndexOf(' ', NAME_LINE_LENGTH);
  const cut = space > 0 ? space : NAME_LINE_LENGTH;
  return [name.slice(0, cut).trim(), name.slice(cut).trim().slice(0, NAME_LINE_LENGTH)];
}

function appendAddress(form: FormData, field: 'to' | 'from', address: PostalAddress): void {
  const [name, company] = splitName(address.name);
  form.append(`${field}[name]`, name);
  if (company !== '') form.append(`${field}[company]`, company);
  form.append(`${field}[address_line1]`, address.line1);
  if (address.line2 !== undefined && address.line2 !== '') form.append(`${field}[address_line2]`, address.line2);
  form.append(`${field}[address_city]`, address.city);
  form.append(`${field}[address_state]`, address.state);
  form.append(`${field}[address_zip]`, address.postal_code);
}

function buildLobLetter(letter: OutboundLetter, from: PostalAddress): FormData {
  const form = new FormData();
  appendAddress(form, 'to', letter.to);
  appendAddress(form, 'from', from);
  form.append('file', new Blob([new Uint8Array(letter.bytes)], { type: 'application/pdf' }), 'letter.pdf');
  form.append('address_placement', 'insert_blank_page');
  form.append('color', 'false');
  form.append('double_sided', 'false');
  form.append('mail_type', 'usps_first_class');
  form.append('use_type', 'operational');
  form.append('metadata[request_id]', letter.sealing.subjectID);
  if (letter.returnEnvelope) {
    form.append('return_envelope', 'true');
    form.append('perforated_page', String(COVER_SHEET_PAGE));
  }
  return form;
}

export type LobMailConfig = {
  // Each mode's secret key; null where not configured.
  readonly apiKeys: Readonly<Record<Mode, string | null>>;
  // Our PO box, printed as the sender.
  readonly from: PostalAddress;
  readonly fetcher: Fetcher;
};

export function createLobMailProvider(config: LobMailConfig): MailProvider {
  const readKey = (mode: Mode): string => {
    const apiKey = config.apiKeys[mode];
    if (apiKey === null) throw createAppError('ERR_CONFIG_INVALID');
    return apiKey;
  };
  return {
    sendLetter: async (letter) => readSendOutcome(await callLob(config.fetcher, {
      apiKey: readKey(letter.sealing.mode), path: '/v1/letters',
      init: { method: 'POST', headers: { 'idempotency-key': letter.sealing.subjectID }, body: buildLobLetter(letter, config.from) },
    })),
    // Only a clear answer counts as none: any other failure throws, so a
    // failed lookup never leads to a second print.
    findLetter: async ({ requestID, mode }) => {
      const query = new URLSearchParams({ 'metadata[request_id]': requestID });
      const response = await callLob(config.fetcher, { apiKey: readKey(mode), path: `/v1/letters?${query.toString()}`, init: { method: 'GET' } });
      if (isRefusedKey(response.status)) return { kind: 'credentials_refused', httpStatus: response.status };
      if (!response.ok) throw createAppError('ERR_INTERNAL');
      const found = letterListSchema.parse(await response.json()).data.find((letter) => letter.deleted !== true);
      return found === undefined ? { kind: 'none' } : { kind: 'found', trackingID: found.id };
    },
    removeLetter: async () => undefined,
  };
}

// A return envelope goes in the #10 envelope, which holds 6 sheets: Lob's
// address page, our cover sheet and the pages after it.
const RETURN_ENVELOPE_SHEETS = 6;
// Lob refuses a letter whose two address lines are longer than this.
const ADDRESS_LINES_LENGTH = 50;

type Parcel = {
  readonly delivery: string;
  readonly address: Pick<PostalAddress, 'line1' | 'line2'> | undefined;
};

export function checkMailAddressFits({ delivery, address }: Parcel): void {
  if (delivery !== 'mail' && delivery !== 'mail_with_return_envelope') return;
  if (address !== undefined && address.line1.length + (address.line2?.length ?? 0) > ADDRESS_LINES_LENGTH) {
    throw createParamError('ERR_INVALID_REQUEST', 'signer.address.line1');
  }
}

// documentPages: the caller's pages and any signature page we append. An
// unbranded request adds its return sheet.
export function checkReturnEnvelopeFits(letter: { readonly delivery: string; readonly branding: 'standard' | 'unbranded'; readonly documentPages: number }): void {
  if (letter.delivery !== 'mail_with_return_envelope') return;
  const addressAndCover = 2;
  const returnSheet = letter.branding === 'unbranded' ? 1 : 0;
  if (addressAndCover + letter.documentPages + returnSheet > RETURN_ENVELOPE_SHEETS) {
    throw createParamError('ERR_PAGE_LIMIT_FOR_RETURN_ENVELOPE', 'delivery');
  }
}

export type AddressVerifier = (address: PostalAddress) => Promise<'deliverable' | 'undeliverable'>;

// The deliverable_* variants (a unit missing, wrong or unneeded) still
// reach the building, so only undeliverable refuses.
const verificationSchema = z.object({
  deliverability: z.enum(['deliverable', 'deliverable_unnecessary_unit', 'deliverable_incorrect_unit', 'deliverable_missing_unit', 'undeliverable']),
});

export function createLobAddressVerifier(apiKey: string, fetcher: Fetcher): AddressVerifier {
  return async (address) => {
    const body = JSON.stringify({
      primary_line: address.line1, secondary_line: address.line2 ?? '', city: address.city, state: address.state, zip_code: address.postal_code,
    });
    const response = await callLob(fetcher, { apiKey, path: '/v1/us_verifications', init: { method: 'POST', headers: { 'content-type': 'application/json' }, body } });
    if (!response.ok) throw createAppError('ERR_INTERNAL');
    const { deliverability } = verificationSchema.parse(await response.json());
    return deliverability === 'undeliverable' ? 'undeliverable' : 'deliverable';
  };
}

export type AddressCheckDeps = {
  // null where Lob has no live key.
  readonly verifier: AddressVerifier | null;
  // takeSpendSlot for a verification, in its own committed transaction: a
  // paid call stays counted whatever happens next.
  readonly takeSlot: () => Promise<SpendSlot>;
  readonly alertOperator: (code: AlertCode, ids: AlertIDs) => Promise<unknown>;
};

// Refuses a live address USPS cannot deliver to, within the account's and
// the platform's verification budgets. Test mode does not call this: every
// verification is paid for.
export async function verifyAddress(deps: AddressCheckDeps, address: PostalAddress): Promise<void> {
  if (deps.verifier === null) throw createAppError('ERR_CONFIG_INVALID');
  const slot = await deps.takeSlot();
  if (!slot.taken) {
    logEvent({ level: 'info', metric: METRIC_OUTBOUND_REFUSED, budget: 'verification', reason: slot.refusedBy });
    throw createAppError('ERR_OUTBOUND_CAPACITY');
  }
  if (slot.alertDue) await deps.alertOperator(ALERT_VERIFICATION_BUDGET, {});
  if ((await deps.verifier(address)) === 'undeliverable') throw createParamError('ERR_ADDRESS_UNDELIVERABLE', 'signer.address');
}

export type OutboundEvent = {
  readonly mode: Mode;
  readonly requestID: string;
  readonly lobEventID: string;
  readonly type: string;
  readonly occurredAt: Date;
};

const recordedSchema = z.object({ recorded: z.boolean() });

// Keeps one Lob tracking event, as pfp_provider. False when the event was
// already kept or no request of that mode has that ID.
export async function recordOutboundEvent(tx: AppTransaction, event: OutboundEvent): Promise<boolean> {
  const rows = await queryRows(tx, sql`select outbound_event_record(
    ${event.mode}, ${event.requestID}, ${event.lobEventID}, ${event.type}, ${event.occurredAt.toISOString()}::timestamptz) as recorded`);
  return recordedSchema.parse(rows[0]).recorded;
}
