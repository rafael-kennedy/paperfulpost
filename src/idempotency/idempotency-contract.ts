// Idempotency-Key (api.md; plan 0006, Idempotency): optional on the wire,
// scoped to the key's account and mode by RLS, kept 24 hours. A replay with
// the same request returns the saved response, which never holds signer_url,
// pdf_url or an endpoint secret; a different request with the same key is
// 409 idempotency_key_reused. Saved responses about a request hold its
// metadata, so they are sealed under that request's key (R1-9), bound to
// their own row. Responses about nothing personal (files, endpoints, quotes)
// are stored as plain JSON. Failed requests save nothing, as Stripe does.
import { and, eq, isNull, lte, or } from 'drizzle-orm';
import { z } from 'zod';
import type { Mode } from '@/accounts/accounts-shared';
import { computeSHA256Hex } from '@/crypto/crypto-contract';
import type { AppTransaction } from '@/database/database-contract';
import { createAppError, createParamError } from '@/errors/app-error';
import { idempotencyKeysTable } from '@/idempotency/idempotency-schema';
import type { SealingContext, VaultClient } from '@/vault/vault-contract';

const KEY_TTL_MS = 24 * 60 * 60 * 1000;
// A claim with no saved response is a lease (V3-10): if the isolate dies
// between claim and save, a retry after this long takes the key over
// instead of getting idempotency_key_in_use for 24 hours. The retry then
// runs the work again, as a call without a key would.
const CLAIM_LEASE_MS = 60 * 1000;
const PLAIN_PREFIX = 'json.';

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
  readonly owner: { readonly accountID: string; readonly mode: Mode; readonly now: Date };
  readonly transact: <T>(work: (tx: AppTransaction) => Promise<T>) => Promise<T>;
  readonly vault: VaultClient;
  readonly responseSchema: z.ZodType<Body>;
  // The current object, for a request whose saved copy delete_data removed.
  readonly renderDeleted: (requestID: string) => Promise<Body>;
  readonly readSealing: (requestID: string) => Promise<SealingContext>;
};

export type IdempotentOutcome<Body> = {
  readonly body: Body;
  // The body to save: without one-time values (links, secrets).
  readonly savedBody: Body;
  readonly sealing: SealingContext | null;
};

type SavedRow = { readonly id: string; readonly requestSHA256: string; readonly responseStatus: number | null; readonly requestID: string | null; readonly responseSealed: string | null };

async function claimKey<Body>(scope: IdempotencyScope<Body>, key: string): Promise<{ claimed: string } | { existing: SavedRow }> {
  return scope.transact(async (tx) => {
    const leaseStart = new Date(scope.owner.now.getTime() - CLAIM_LEASE_MS);
    await tx.delete(idempotencyKeysTable).where(and(eq(idempotencyKeysTable.key, key), or(
      lte(idempotencyKeysTable.expiresAt, scope.owner.now),
      and(isNull(idempotencyKeysTable.responseStatus), lte(idempotencyKeysTable.createdAt, leaseStart)),
    )));
    const inserted = await tx.insert(idempotencyKeysTable).values({
      accountID: scope.owner.accountID, mode: scope.owner.mode, key, requestSHA256: scope.fingerprint,
      createdAt: scope.owner.now, expiresAt: new Date(scope.owner.now.getTime() + KEY_TTL_MS),
    }).onConflictDoNothing().returning({ id: idempotencyKeysTable.id });
    const claimed = inserted[0]?.id;
    if (claimed !== undefined) return { claimed };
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

async function replay<Body>(scope: IdempotencyScope<Body>, row: SavedRow): Promise<Body> {
  if (row.requestSHA256 !== scope.fingerprint) throw createAppError('ERR_IDEMPOTENCY_KEY_REUSED');
  if (row.responseStatus === null) throw createAppError('ERR_IDEMPOTENCY_KEY_IN_USE');
  if (row.responseSealed === null) {
    if (row.requestID === null) throw createAppError('ERR_INTERNAL');
    return scope.renderDeleted(row.requestID);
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
  await scope.transact(async (tx) => {
    await tx.update(idempotencyKeysTable).set({ responseStatus: row.status, requestID: outcome.sealing?.subjectID ?? null, responseSealed })
      .where(eq(idempotencyKeysTable.id, row.id));
  });
}

// Runs work once per key. replayed is true when the saved response is
// returned instead.
export async function runIdempotent<Body>(scope: IdempotencyScope<Body>, status: number, work: () => Promise<IdempotentOutcome<Body>>): Promise<{ body: Body; replayed: boolean }> {
  if (scope.key === null) return { body: (await work()).body, replayed: false };
  const claim = await claimKey(scope, scope.key);
  if ('existing' in claim) return { body: await replay(scope, claim.existing), replayed: true };
  let outcome: IdempotentOutcome<Body>;
  try {
    outcome = await work();
  } catch (error) {
    await scope.transact(async (tx) => tx.delete(idempotencyKeysTable).where(eq(idempotencyKeysTable.id, claim.claimed)));
    throw error;
  }
  await save(scope, { id: claim.claimed, status }, outcome);
  return { body: outcome.body, replayed: false };
}
