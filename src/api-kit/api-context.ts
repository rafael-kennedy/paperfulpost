// What every /v1 and dashboard handler gets: its dependencies, the
// request's reference, and the principal the request was authenticated
// as: an API key, or a dashboard session. Identity is never passed to the
// database: only the key's or session token's HMAC is, and the database
// derives the account and mode from it.
import type { ImbSettings } from '@/postal/postal-contract';
import type { ReceiptKeySets } from '@/receipts/receipts-shared';
import type { Context } from 'hono';
import type { BlobStore } from '@/blobs/blobs-contract';
import type { Clock } from '@/clock/clock-contract';
import { createAppError } from '@/errors/app-error';
import { runInTransaction, type AppDatabase, type AppTransaction } from '@/database/database-contract';
import type { RateLimiter } from '@/rate-limits/rate-limits-contract';
import type { PDFWorkerClient } from '@/pdf-worker/pdf-worker-contract';
import type { VaultClient } from '@/vault/vault-contract';
import type { MarkerStore } from '@/events/events-contract';
import type { AddressVerifier, MailProvider, PostalAddress } from '@/mail/mail-contract';
import type { WebhookQueue } from '@/webhooks/webhooks-contract';
import type { AppEnvName } from '@/env/env-contract';
import type { AuthenticatedKey } from '@/api-kit/authenticate-api-key';
import type { AuthenticatedSession } from '@/api-kit/authenticate-session';
import type { PaymentsConfig } from '@/payments/payments-contract';
import type { AlertCode } from '@/ops-alerts/ops-alerts-shared';
import type { AlertIDs } from '@/ops-alerts/ops-alerts-contract';
import type { Mode } from '@/accounts/accounts-shared';
import type { TaskQueue } from '@/tasks/tasks-contract';
import type { EmailProvider } from '@/email/email-contract';

export type APIDeps = {
  // Names the session cookie: without the __Host- prefix only locally.
  readonly appEnv: AppEnvName;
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
  // Outbound letters, per mode: Lob where its key is set, else the fake
  // for test mode. Only the send_letter task sends.
  readonly mail: MailProvider;
  // MAIL_FROM_ADDRESS, our PO box, which every cover sheet prints; null
  // when unset, which refuses live creates.
  readonly returnAddress: PostalAddress | null;
  // The pfp-tasks queue: send_letter tasks after a mailed create commits.
  readonly tasks: TaskQueue;
  // Each mode's Lob webhook secret; null refuses that mode's events.
  readonly lobWebhookSecrets: Readonly<Record<Mode, string | null>>;
  // Lob's live address verification; null without a live key, which
  // refuses live mailed creates.
  readonly verifyAddress: AddressVerifier | null;
  // The signer email of a delivery: "email" create, sent after its commit.
  readonly email: EmailProvider;
  // The auth Worker (AUTH service binding), which answers every /auth/*
  // request: its pages and its calls.
  readonly auth: (request: Request) => Promise<Response>;
  // The Stripe webhook's connection, as pfp_provider: it reaches top-ups
  // and the ledger only through the stripe_* definer functions.
  readonly providerDatabase: AppDatabase;
  // Stripe (or the fake) and the webhook signing secret, per mode.
  readonly payments: PaymentsConfig;
  // What a live cover sheet's Intelligent Mail barcode is built from; null
  // until there is a Mailer ID.
  readonly imb: ImbSettings | null;
  // The DEADLINES KV namespace, for deadline markers.
  readonly deadlines: MarkerStore;
  // The receipt public keys published at /.well-known/: committed in
  // src/receipts/receipt-public-keys.json for deploys.
  readonly receiptKeySets: ReceiptKeySets;
  // Never throws: an alert is a side effect of work already done.
  readonly alertOperator: (code: AlertCode, ids: AlertIDs) => Promise<unknown>;
  readonly secrets: {
    readonly apiKeyPepper: string; readonly signerLinkPepper: string; readonly signerSessionKey: string; readonly filesLinkSigningKey: string;
    // Page codes and hints: their own key, shared only with the
    // intake, which never holds the signer link pepper.
    readonly pageCodePepper: string;
    // The dashboard session cookie's token is matched as its HMAC under
    // this, shared with the auth Worker.
    readonly sessionPepper: string;
  };
};

// Who is calling: an API key (/v1) or a dashboard session
// (/dashboard/api). Each is made only by its own authenticate function.
export type AuthenticatedPrincipal = AuthenticatedKey | AuthenticatedSession;

export type APIHonoEnv = { Variables: { deps: APIDeps; requestRef: string; principal: AuthenticatedPrincipal | undefined } };

export type APIContext = Context<APIHonoEnv>;

export function readPrincipal(c: APIContext): AuthenticatedPrincipal {
  const principal = c.var.principal;
  if (principal === undefined) throw createAppError('ERR_API_KEY_MISSING');
  return principal;
}

// What an operation acting for an authenticated principal may use. K
// names the dependencies it touches, so its signature lists them; the
// database and the clock are always there, because every account
// transaction needs them. A route's full scope fits any narrower one.
export type AccountScope<K extends keyof APIDeps = never> = {
  readonly principal: AuthenticatedPrincipal;
  readonly deps: Pick<APIDeps, K | 'database' | 'clock'>;
};

export function readAccountScope(c: APIContext): AccountScope<keyof APIDeps> {
  return { principal: readPrincipal(c), deps: c.var.deps };
}

// One transaction as pfp_app under the scope's principal: every row it
// reads or writes is held to that key's or session's account and mode by
// RLS, and definer functions see the session for step-up and attribution.
export async function runAccountTransaction<T>(scope: AccountScope, work: (tx: AppTransaction) => Promise<T>): Promise<T> {
  const { deps, principal } = scope;
  const clockOverride = deps.clock.override();
  switch (principal.kind) {
    case 'key':
      return runInTransaction(deps.database, { role: 'pfp_app', apiKeyHMAC: principal.keyHMAC, clockOverride }, work);
    case 'session':
      return runInTransaction(deps.database, { role: 'pfp_app', apiKeyHMAC: null, session: { tokenHMAC: principal.sessionHMAC, mode: principal.mode }, clockOverride }, work);
  }
}

// The hosts the fetch guard refuses besides paperfulpost.com: our own
// configured origins.
export function readOwnHosts(deps: Pick<APIDeps, 'origins'>): string[] {
  return [new URL(deps.origins.app).hostname, new URL(deps.origins.files).hostname];
}
