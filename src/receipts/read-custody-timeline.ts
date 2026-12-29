// The custody record of one request, as GET
// /v1/signature_requests/{id}/custody_events shows it, read in the caller's
// account transaction: RLS holds every read to the principal's account and
// mode, so another account's request is resource_missing.
import { sql } from 'drizzle-orm';
import { z } from 'zod';
import { MODES } from '@/accounts/accounts-shared';
import { toISO } from '@/clock/clock-contract';
import { createAppError } from '@/errors/app-error';
import { queryRows, type AppTransaction } from '@/database/database-contract';

// Who acted, as the timeline names it: the account's key or dashboard,
// one of our staff, the mail carrier's tracking, or paperfulpost itself.
type CustodyActorKind = 'account' | 'staff' | 'carrier' | 'system';

type CustodyReview = { readonly answer: string; readonly blank_fields: number[] };
type CustodyCorrection = { readonly value: CustodyReview; readonly previous: CustodyReview };

type CustodyEvent = {
  readonly seq: number;
  readonly type: string;
  readonly created: string;
  readonly actor: CustodyActorKind;
  readonly role: string | null;
  readonly corrects_seq: number | null;
  readonly correction: CustodyCorrection | null;
  readonly details: Record<string, unknown>;
  readonly hash: string | null;
  readonly prev_hash: string | null;
};

type CustodyTimeline = {
  readonly object: 'custody_timeline';
  readonly signature_request: string;
  readonly livemode: boolean;
  readonly events: CustodyEvent[];
  readonly receipt: string | null;
  readonly receipt_addenda: string[];
};

const requestRowSchema = z.object({ id: z.string(), mode: z.enum(MODES), traceable: z.boolean() });

const entryRowSchema = z.object({
  seq: z.number().int(), type: z.string(), actor: z.string(), role: z.string().nullable(), body: z.record(z.string(), z.unknown()),
  created_at: z.coerce.date(), prev_hash: z.string(), hash: z.string(),
});
type EntryRow = z.infer<typeof entryRowSchema>;

const reviewSchema = z.object({ answer: z.string(), blank_fields: z.array(z.number().int()) });
const correctionBodySchema = z.object({ corrects_seq: z.number().int(), value: reviewSchema, previous: reviewSchema });

const jwsRowSchema = z.object({ jws: z.string() });

function readActorKind(actor: string): CustodyActorKind {
  if (actor.startsWith('api_key:') || actor.startsWith('account_user:')) return 'account';
  if (actor.startsWith('staff:')) return 'staff';
  if (actor.startsWith('provider:')) return 'carrier';
  return 'system';
}

// Hashes in an entry's body (a scan's SHA-256) are part of what
// traceability buys.
const HASH_KEY = /sha256|hash/u;

function toCustodyEvent(row: EntryRow, traceable: boolean): CustodyEvent {
  const correction = row.type === 'correction' ? correctionBodySchema.safeParse(row.body) : null;
  const fixed = correction?.success === true ? correction.data : null;
  return {
    seq: row.seq,
    type: row.type,
    created: toISO(row.created_at),
    actor: readActorKind(row.actor),
    role: row.role,
    corrects_seq: fixed?.corrects_seq ?? null,
    correction: fixed === null ? null : { value: fixed.value, previous: fixed.previous },
    details: traceable ? row.body : Object.fromEntries(Object.entries(row.body).filter(([key]) => !HASH_KEY.test(key))),
    hash: traceable ? row.hash : null,
    prev_hash: traceable ? row.prev_hash : null,
  };
}

export async function readCustodyTimeline(tx: AppTransaction, requestID: string): Promise<CustodyTimeline> {
  const [found] = await queryRows(tx, sql`select r.id, r.mode, coalesce('traceability' = any(a.features), false) as traceable
    from requests r left join accounts a on a.id = r.account_id where r.id = ${requestID}`);
  if (found === undefined) throw createAppError('ERR_NOT_FOUND');
  const request = requestRowSchema.parse(found);
  const entries = (await queryRows(tx, sql`select seq, type, actor, role, body, created_at, prev_hash, hash from custody_events
    where chain = ${`request:${request.id}`} order by seq`)).map((raw) => entryRowSchema.parse(raw));
  const receipt = request.traceable ? (await queryRows(tx, sql`select jws from receipts where request_id = ${request.id}`))[0] : undefined;
  const addenda = request.traceable ? await queryRows(tx, sql`select jws from receipt_addenda where request_id = ${request.id} order by seq`) : [];
  return {
    object: 'custody_timeline',
    signature_request: request.id,
    livemode: request.mode === 'live',
    events: entries.map((row) => toCustodyEvent(row, request.traceable)),
    receipt: receipt === undefined ? null : jwsRowSchema.parse(receipt).jws,
    receipt_addenda: addenda.map((raw) => jwsRowSchema.parse(raw).jws),
  };
}
