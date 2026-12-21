// What every /v1 handler gets: its dependencies, the request's reference,
// and the API key the request was authenticated with. Identity is never
// passed to the database: only the key's HMAC is, and the database derives
// the account and mode from it.
import type { Context } from 'hono';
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
import type { AuthenticatedKey } from '@/api-kit/authenticate-api-key';

export type APIDeps = {
  readonly database: AppDatabase;
  // The signer routes' connection, as pfp_public: it reaches only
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
  // resent deliveries.
  readonly queue: WebhookQueue;
  // KV, holding only outbox:last_write, the idle sweeper's gate.
  readonly outboxMarker: MarkerStore;
  // Outbound letters: the fake provider for test mode.
  readonly mail: MailProvider;
  // The auth Worker (AUTH service binding), which answers every /auth/*
  // request: its pages and its calls.
  readonly auth: (request: Request) => Promise<Response>;
  readonly secrets: {
    readonly apiKeyPepper: string; readonly signerLinkPepper: string; readonly signerSessionKey: string; readonly filesLinkSigningKey: string;
    // Page codes and hints: their own key, shared only with the
    // intake, which never holds the signer link pepper.
    readonly pageCodePepper: string;
  };
};

export type APIHonoEnv = { Variables: { deps: APIDeps; requestRef: string; apiKey: AuthenticatedKey | undefined } };

export type APIContext = Context<APIHonoEnv>;

export function readAPIKey(c: APIContext): AuthenticatedKey {
  const key = c.var.apiKey;
  if (key === undefined) throw createAppError('ERR_API_KEY_MISSING');
  return key;
}

// What an operation acting for an authenticated key may use. K names the
// dependencies it touches, so its signature lists them; the database and
// the clock are always there, because every account transaction needs
// them. A route's full scope fits any narrower one.
export type AccountScope<K extends keyof APIDeps = never> = {
  readonly key: AuthenticatedKey;
  readonly deps: Pick<APIDeps, K | 'database' | 'clock'>;
};

export function readAccountScope(c: APIContext): AccountScope<keyof APIDeps> {
  return { key: readAPIKey(c), deps: c.var.deps };
}

// One transaction as pfp_app under the scope's key: every row it reads
// or writes is held to that key's account and mode by RLS.
export async function runAccountTransaction<T>(scope: AccountScope, work: (tx: AppTransaction) => Promise<T>): Promise<T> {
  const { deps } = scope;
  return runInTransaction(deps.database, { role: 'pfp_app', apiKeyHMAC: scope.key.keyHMAC, clockOverride: deps.clock.override() }, work);
}

// The hosts the fetch guard refuses besides paperfulpost.com: our own
// configured origins.
export function readOwnHosts(deps: Pick<APIDeps, 'origins'>): string[] {
  return [new URL(deps.origins.app).hostname, new URL(deps.origins.files).hostname];
}
