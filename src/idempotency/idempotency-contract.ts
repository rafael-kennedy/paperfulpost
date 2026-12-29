// Idempotency-Key (api.md, Idempotency): optional on the wire,
// scoped to the key's account and mode by RLS, kept 24 hours. A replay with
// the same request returns the saved response, which never holds signer_url,
// pdf_url or an endpoint secret; a different request with the same key is
// 409 idempotency_key_reused. Saved responses about a request hold its
// metadata, so they are sealed under that request's key, bound to
// their own row. Responses about nothing personal (files, endpoints, quotes)
// are stored as plain JSON. Failed requests save nothing, as Stripe does.
//
// A route whose work must never run twice (a create, a cancel, a signer
// link rotation) binds the claim to its object inside its own commit
// transaction. From then on the claim is never taken over or
// deleted: a retry that finds it without a saved response renders the
// object as it is now, saves that and answers it as a replay. A claim with
// neither a response nor an object answers idempotency_key_in_use until
// its lease ends; a retry may then take it over, and the slow first
// attempt then fails at its bind and rolls back instead of committing a
// duplicate.
import { and, eq, inArray, isNull, lt, lte, or } from 'drizzle-orm';
import { z } from 'zod';
import type { Mode } from '@/accounts/accounts-shared';
import { computeSHA256Hex } from '@/crypto/crypto-contract';
import type { AppTransaction } from '@/database/database-contract';
import { putDeadlineMarker } from '@/deadlines/deadlines-contract';
import type { MarkerStore } from '@/events/events-contract';
import { createAppError, createParamError } from '@/errors/app-error';
import { idempotencyKeysTable } from '@/idempotency/idempotency-schema';
import type { SealingContext, VaultClient } from '@/vault/vault-contract';
import { DAY } from '@/clock/clock-contract';

const KEY_TTL_MS = DAY;
// A claim with no saved response and no bound object is a lease:
// if the isolate dies before the work commits, a retry after this long
// takes the key over instead of getting idempotency_key_in_use for 24
// hours. Nothing of the first attempt committed, or its bind would have
// set request_id.
const CLAIM_LEASE_MS = 60 * 1000;
const PLAIN_PREFIX = 'json.';
// request_delete_data overwrites a request's fingerprints with this prefix
// and the claim's route: the body hash covered the
// signer's name and address, the route holds none. It can never equal a
// real SHA-256 hex digest.
const DELETED_PREFIX = 'deleted:';
// Expired rows of the key's account and mode removed per claim: bounded, so a
// claim stays fast, and no cron is needed.
const EXPIRED_CLEANUP_LIMIT = 20;

export function readIdempotencyKey(header: string | undefined): string | null {
  if (header === undefined) return null;
  if (header.length < 1 || header.length > 255) throw createParamError('ERR_INVALID_REQUEST', 'Idempotency-Key');
  return header;
}

// Key order does not matter, so a client that rebuilds its body in another
// order still matches; multipart boundaries never enter it.
function canonicalJSON(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(canonicalJSON).join(',')}]`;
  if (typeof value === 'object' && value !== null) {
    const entries = Object.entries(value).filter(([, entry]) => entry !== undefined).sort(([left], [right]) => (left < right ? -1 : 1));
    return `{${entries.map(([key, entry]) => `${JSON.stringify(key)}:${canonicalJSON(entry)}`).join(',')}}`;
  }
  return JSON.stringify(value);
}

// What makes two requests "the same": method, path, the parsed body and the
// uploaded file's SHA-256.
export async function fingerprintRequest(parts: { readonly method: string; readonly path: string; readonly body: unknown; readonly uploadSHA256: string | null }): Promise<string> {
  return computeSHA256Hex(new TextEncoder().encode(canonicalJSON(parts)));
}

export type IdempotencyScope<Body> = {
  readonly key: string | null;
  readonly fingerprint: string;
  // Method and path, for example 'POST /v1/signature_requests'.
  readonly route: string;
  readonly owner: { readonly accountID: string; readonly mode: Mode; readonly now: Date };
  readonly transact: <T>(work: (tx: AppTransaction) => Promise<T>) => Promise<T>;
  readonly vault: VaultClient;
  // The DEADLINES marker store, for each key's deletion at its expiry.
  readonly deadlines: MarkerStore;
  readonly responseSchema: z.ZodType<Body>;
  // The object as it is now, without one-time values: for a claim bound to
  // an object whose response was never saved, and for a saved response
  // that delete_data removed.
  readonly renderCurrent: (objectID: string) => Promise<IdempotentOutcome<Body>>;
  readonly readSealing: (requestID: string) => Promise<SealingContext>;
};

export type IdempotentOutcome<Body> = {
  readonly body: Body;
  // The body to save: without one-time values (links, secrets).
  readonly savedBody: Body;
  readonly sealing: SealingContext | null;
};

// Called inside the work's commit transaction with the ID of the object it
// creates or changes. Throws, so the transaction rolls back, when the claim
// is no longer this attempt's (a retry took it over after the lease).
export type BindClaim = (tx: AppTransaction, objectID: string) => Promise<void>;

type SavedRow = { readonly id: string; readonly requestSHA256: string; readonly responseStatus: number | null; readonly requestID: string | null; readonly responseSealed: string | null };

async function claimKey<Body>(scope: IdempotencyScope<Body>, key: string): Promise<{ claimed: string } | { existing: SavedRow }> {
  return scope.transact(async (tx) => {
    const leaseStart = new Date(scope.owner.now.getTime() - CLAIM_LEASE_MS);
    // RLS already holds the transaction to the key's account and mode; the
    // explicit match lets the expiry index serve the lookup.
    const expired = tx.select({ id: idempotencyKeysTable.id }).from(idempotencyKeysTable).where(and(
      eq(idempotencyKeysTable.accountID, scope.owner.accountID), eq(idempotencyKeysTable.mode, scope.owner.mode), lt(idempotencyKeysTable.expiresAt, scope.owner.now),
    )).limit(EXPIRED_CLEANUP_LIMIT);
    await tx.delete(idempotencyKeysTable).where(inArray(idempotencyKeysTable.id, expired));
    await tx.delete(idempotencyKeysTable).where(and(eq(idempotencyKeysTable.key, key), or(
      lte(idempotencyKeysTable.expiresAt, scope.owner.now),
      and(isNull(idempotencyKeysTable.responseStatus), isNull(idempotencyKeysTable.requestID), lte(idempotencyKeysTable.createdAt, leaseStart)),
    )));
    const inserted = await tx.insert(idempotencyKeysTable).values({
      accountID: scope.owner.accountID, mode: scope.owner.mode, key, requestSHA256: scope.fingerprint, route: scope.route,
      createdAt: scope.owner.now, expiresAt: new Date(scope.owner.now.getTime() + KEY_TTL_MS),
    }).onConflictDoNothing().returning({ id: idempotencyKeysTable.id });
    const claimed = inserted[0]?.id;
    if (claimed !== undefined) {
      await putDeadlineMarker(scope.deadlines, { dueAt: new Date(scope.owner.now.getTime() + KEY_TTL_MS), granularity: 'day' }, scope.owner.now);
      return { claimed };
    }
    const rows = await tx.select({
      id: idempotencyKeysTable.id, requestSHA256: idempotencyKeysTable.requestSHA256, responseStatus: idempotencyKeysTable.responseStatus,
      requestID: idempotencyKeysTable.requestID, responseSealed: idempotencyKeysTable.responseSealed,
    }).from(idempotencyKeysTable).where(eq(idempotencyKeysTable.key, key));
    const existing = rows[0];
    if (existing === undefined) throw createAppError('ERR_IDEMPOTENCY_KEY_IN_USE');
    return { existing };
  });
}

function parsePlain(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch (error) {
    throw createAppError('ERR_INTERNAL', error);
  }
}

// The work committed (the claim is bound) but its response was never
// saved: show the object as it is now, and save that for later replays.
async function replayBound<Body>(scope: IdempotencyScope<Body>, row: { readonly id: string; readonly status: number; readonly objectID: string }): Promise<Body> {
  const outcome = await scope.renderCurrent(row.objectID);
  await save(scope, { id: row.id, status: row.status }, outcome);
  return outcome.savedBody;
}

async function replay<Body>(scope: IdempotencyScope<Body>, row: SavedRow, status: number): Promise<Body> {
  // The request's data was deleted, so its body fingerprint is gone: a
  // retry with the key on the same method and path gets the current
  // (deleted) object, whatever its body, and never creates a second
  // request. On another route the sentinel differs, so the check below
  // answers idempotency_key_reused as before deletion.
  if (row.requestSHA256 === `${DELETED_PREFIX}${scope.route}` && row.requestID !== null) return (await scope.renderCurrent(row.requestID)).savedBody;
  if (row.requestSHA256 !== scope.fingerprint) throw createAppError('ERR_IDEMPOTENCY_KEY_REUSED');
  return replaySame(scope, row, status);
}

// The same request as the first: its saved response, or the object.
async function replaySame<Body>(scope: IdempotencyScope<Body>, row: SavedRow, status: number): Promise<Body> {
  if (row.responseStatus === null) {
    if (row.requestID === null) throw createAppError('ERR_IDEMPOTENCY_KEY_IN_USE');
    return replayBound(scope, { id: row.id, status, objectID: row.requestID });
  }
  if (row.responseSealed === null) {
    if (row.requestID === null) throw createAppError('ERR_INTERNAL');
    return (await scope.renderCurrent(row.requestID)).savedBody;
  }
  if (row.responseSealed.startsWith(PLAIN_PREFIX)) return scope.responseSchema.parse(parsePlain(row.responseSealed.slice(PLAIN_PREFIX.length)));
  if (row.requestID === null) throw createAppError('ERR_INTERNAL');
  const field = `idempotency_response:${row.id}`;
  const opened = await scope.vault.openFields(await scope.readSealing(row.requestID), { [field]: row.responseSealed });
  return scope.responseSchema.parse(parsePlain(opened[field] ?? ''));
}

async function save<Body>(scope: IdempotencyScope<Body>, row: { readonly id: string; readonly status: number }, outcome: IdempotentOutcome<Body>): Promise<void> {
  const json = JSON.stringify(outcome.savedBody);
  const field = `idempotency_response:${row.id}`;
  const responseSealed = outcome.sealing === null ? `${PLAIN_PREFIX}${json}` : (await scope.vault.sealFields(outcome.sealing, { [field]: json }))[field] ?? null;
  // A bound claim keeps its object ID when the response is plain. The first
  // save wins, so a replay racing the first attempt never overwrites it.
  await scope.transact(async (tx) => {
    await tx.update(idempotencyKeysTable).set({ responseStatus: row.status, responseSealed, ...(outcome.sealing === null ? {} : { requestID: outcome.sealing.subjectID }) })
      .where(and(eq(idempotencyKeysTable.id, row.id), isNull(idempotencyKeysTable.responseStatus)));
  });
}

function bindClaimTo(claimID: string): BindClaim {
  return async (tx, objectID) => {
    const bound = await tx.update(idempotencyKeysTable).set({ requestID: objectID })
      .where(and(eq(idempotencyKeysTable.id, claimID), isNull(idempotencyKeysTable.responseStatus)))
      .returning({ id: idempotencyKeysTable.id });
    if (bound.length === 0) throw createAppError('ERR_IDEMPOTENCY_KEY_IN_USE');
  };
}

const bindNothing: BindClaim = async () => Promise.resolve();

// Runs work once per key. replayed is true when the saved response, or the
// object a committed first attempt left, is returned instead.
export async function runIdempotent<Body>(scope: IdempotencyScope<Body>, status: number, work: (bind: BindClaim) => Promise<IdempotentOutcome<Body>>): Promise<{ body: Body; replayed: boolean }> {
  if (scope.key === null) return { body: (await work(bindNothing)).body, replayed: false };
  const claim = await claimKey(scope, scope.key);
  if ('existing' in claim) return { body: await replay(scope, claim.existing, status), replayed: true };
  let outcome: IdempotentOutcome<Body>;
  try {
    outcome = await work(bindClaimTo(claim.claimed));
  } catch (error) {
    // Once bound, the work committed: the claim stays so a retry replays it.
    // Only a claim whose work never committed is freed.
    await scope.transact(async (tx) => tx.delete(idempotencyKeysTable).where(and(eq(idempotencyKeysTable.id, claim.claimed), isNull(idempotencyKeysTable.requestID))));
    throw error;
  }
  await save(scope, { id: claim.claimed, status }, outcome);
  return { body: outcome.body, replayed: false };
}
