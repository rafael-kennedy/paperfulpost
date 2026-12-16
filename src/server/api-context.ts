// What every /v1 handler gets: its dependencies, the request's reference,
// and the API key the request was authenticated with. Identity is never
// passed to the database: only the key's HMAC is, and the database derives
// the account and mode from it (R1-2).
import type { Context } from 'hono';
import type { Mode } from '@/accounts/accounts-shared';
import type { BlobStore } from '@/blobs/blobs-contract';
import type { Clock } from '@/clock/clock-contract';
import { createAppError } from '@/errors/app-error';
import { runInTransaction, type AppDatabase, type AppTransaction } from '@/database/database-contract';
import type { RateLimiter } from '@/rate-limits/rate-limits-contract';
import type { PDFWorkerClient } from '@/pdf-worker/pdf-worker-contract';
import type { VaultClient } from '@/vault/vault-contract';
import type { MarkerStore } from '@/events/events-contract';
import type { MailProvider } from '@/mail/mail-contract';
import type { WebhookQueue } from '@/webhooks/webhooks-contract';

export type APIDeps = {
  readonly database: AppDatabase;
  // The signer routes' connection, as pfp_public (unit 3): it reaches only
  // the signer resolvers, never a caller table.
  readonly publicDatabase: AppDatabase;
  // The signer page's built files (Workers Static Assets in a Worker).
  readonly assets: (request: Request) => Promise<Response>;
  readonly vault: VaultClient;
  // Every read of a caller's PDF, in the pdf Worker's own isolate.
  readonly pdf: PDFWorkerClient;
  readonly blobs: BlobStore;
  readonly clock: Clock;
  readonly rateLimiter: RateLimiter;
  // Outbound fetch for caller-supplied URLs, always through the fetch guard.
  readonly fetcher: (request: Request) => Promise<Response>;
  // signer_url is built on the app origin, pdf_url on the files origin.
  readonly origins: { readonly app: string; readonly files: string };
  // The webhooks queue: outbox IDs after each event transaction, and
  // resent deliveries (unit 4).
  readonly queue: WebhookQueue;
  // KV, holding only outbox:last_write, the idle sweeper's gate (unit 4).
  readonly outboxMarker: MarkerStore;
  // Outbound letters: the fake provider for test mode (unit 5p).
  readonly mail: MailProvider;
  readonly secrets: {
    readonly apiKeyPepper: string; readonly signerLinkPepper: string; readonly signerSessionKey: string; readonly filesLinkSigningKey: string;
    // Page codes and hints (unit 5p): their own key, shared only with the
    // intake, which never holds the signer link pepper.
    readonly pageCodePepper: string;
  };
};

// The authenticated key: its row ID and HMAC, and the account and mode the
// database derived from that HMAC.
export type AuthenticatedKey = { readonly keyID: string; readonly keyHMAC: string; readonly accountID: string; readonly mode: Mode };

// The one dated version (api.md, Versioning). A Paperful-Version header
// may name it; any other value is refused.
export const API_VERSION = '2027-01-15';

export type APIHonoEnv = { Variables: { deps: APIDeps; requestRef: string; apiKey: AuthenticatedKey | undefined } };

export type APIContext = Context<APIHonoEnv>;

export function readAPIKey(c: APIContext): AuthenticatedKey {
  const key = c.var.apiKey;
  if (key === undefined) throw createAppError('ERR_API_KEY_MISSING');
  return key;
}

// One transaction as pfp_app under the request's key: every row it reads
// or writes is held to that key's account and mode by RLS.
export async function runAccountTransaction<T>(c: APIContext, work: (tx: AppTransaction) => Promise<T>): Promise<T> {
  const deps = c.var.deps;
  return runInTransaction(deps.database, { role: 'pfp_app', apiKeyHMAC: readAPIKey(c).keyHMAC, clockOverride: deps.clock.override() }, work);
}

// The hosts the fetch guard refuses besides paperfulpost.com: our own
// configured origins.
export function readOwnHosts(deps: APIDeps): string[] {
  return [new URL(deps.origins.app).hostname, new URL(deps.origins.files).hostname];
}
