// Wires a POST route to the idempotency store: the Idempotency-Key header,
// the request's fingerprint, and the caller's own account and mode.
import type { z } from 'zod';
import { createAppError } from '@/errors/app-error';
import { fingerprintRequest, readIdempotencyKey, runIdempotent, type BindClaim, type IdempotentOutcome } from '@/idempotency/idempotency-contract';
import { readPrincipal, runAccountTransaction, type APIContext, readAccountScope } from '@/api-kit/api-context';
import type { SealingContext } from '@/vault/vault-contract';

export type IdempotentRoute<Body> = {
  readonly body: unknown;
  readonly uploadSHA256?: string | null;
  readonly responseSchema: z.ZodType<Body>;
  readonly status: number;
  // The object as it is now, without one-time values: for a claim
  // whose work committed but whose response was never saved, and for a
  // request whose saved response delete_data removed.
  readonly renderCurrent?: (objectID: string) => Promise<IdempotentOutcome<Body>>;
  // The key a sealed saved response opens under: the subject's own (a
  // request, a file, an endpoint with metadata).
  readonly readSealing: (subjectID: string) => Promise<SealingContext>;
};

export async function runIdempotentRoute<Body>(c: APIContext, route: IdempotentRoute<Body>, work: (bind: BindClaim) => Promise<IdempotentOutcome<Body>>): Promise<Body> {
  const deps = c.var.deps;
  const key = readPrincipal(c);
  const result = await runIdempotent({
    key: readIdempotencyKey(c.req.header('idempotency-key')),
    fingerprint: await fingerprintRequest({ method: c.req.method, path: c.req.path, body: route.body, uploadSHA256: route.uploadSHA256 ?? null }),
    route: `${c.req.method} ${c.req.path}`,
    owner: { accountID: key.accountID, mode: key.mode, now: deps.clock.now() },
    transact: async (transaction) => runAccountTransaction(readAccountScope(c), transaction),
    vault: deps.vault,
    deadlines: deps.deadlines,
    responseSchema: route.responseSchema,
    renderCurrent: route.renderCurrent ?? (async () => Promise.reject(createAppError('ERR_INTERNAL'))),
    readSealing: route.readSealing,
  }, route.status, work);
  if (result.replayed) c.header('Idempotent-Replayed', 'true');
  return result.body;
}
