// The API Worker (workers/api/wrangler.jsonc): /v1/*, and the
// signer page, its built assets and its /signer/* calls. It reaches the
// database through Hyperdrive as pfp_app (the API) and as pfp_public (the
// signer routes), and the vault, the pdf Worker and the auth Worker
// (every /auth/* request) through service bindings. It also consumes the
// pfp-tasks queue (letters to Lob) and, each minute, resends tasks whose
// send after commit failed.
import { systemClock } from '@/clock/clock-contract';
import { openPostgresDatabase } from '@/database/database-contract';
import { createR2BlobStore } from '@/blobs/blobs-contract';
import {
  hasMethods, readAppEnvName, readBinding, readHyperdriveURL, readOptionalSecret, readRequiredSecret, readRequiredURL, readWorkerEnv, type AppEnvName,
  type WorkerEnv,
} from '@/env/env-contract';
import { logDebugCause, logEvent } from '@/logging/logging-contract';
import { readOperatorAlertDeps, sendOperatorAlert, type AlertIDs } from '@/ops-alerts/ops-alerts-contract';
import type { AlertCode } from '@/ops-alerts/ops-alerts-shared';
import { createFakePaymentProvider, createStripePaymentProvider, type PaymentsConfig } from '@/payments/payments-contract';
import { readRateLimitBindings } from '@/rate-limits/rate-limits-contract';
import type { APIDeps } from '@/api-kit/api-context';
import { createAPIApp } from '@/api/create-api-app';
import { createPDFWorkerClient } from '@/pdf-worker/pdf-worker-contract';
import { createVaultClient } from '@/vault/vault-contract';
import { readDeadlineMarkerStore } from '@/deadlines/deadlines-contract';
import { createKVMarkerStore } from '@/events/events-contract';
import {
  createFakeAddressVerifier, createFakeMailProvider, createLobAddressVerifier, createLobMailProvider, readMailFromAddress, routeMailByMode, type AddressVerifier, type MailProvider,
  type PostalAddress,
} from '@/mail/mail-contract';
import type { TaskMessage } from '@/tasks/tasks-contract';
import { readEmailProvider } from '@/email/email-contract';
import { consumeTask, readTaskRetryDelaySeconds, sweepTasks } from '@/api/consume-task';
import { createBindingQueue } from '@/queues/queues-contract';
import { receiptKeySetsSchema, type ReceiptKeySets } from '@/receipts/receipts-shared';
import committedReceiptKeys from '@/receipts/receipt-public-keys.json';
import type { WebhookMessage } from '@/webhooks/webhooks-contract';

type Fetcher = { fetch: (request: Request) => Promise<Response> };

const fetchStripe = async (request: Request): Promise<Response> => fetch(request);

// Local runs use the fake Checkout for both modes, so the go-live path can
// be walked without Stripe; deploys use Stripe with each mode's secret key. A mode whose key or
// webhook secret is unset refuses top-ups and webhooks.
function readPaymentsConfig(env: WorkerEnv, appEnv: AppEnvName, appOrigin: string): PaymentsConfig {
  const webhookSecrets = { test: readOptionalSecret(env['STRIPE_WEBHOOK_SECRET_TEST']), live: readOptionalSecret(env['STRIPE_WEBHOOK_SECRET_LIVE']) };
  if (appEnv === 'local') return { providers: { test: createFakePaymentProvider(appOrigin), live: createFakePaymentProvider(appOrigin, 'live') }, webhookSecrets };
  if (appEnv !== 'production') return { providers: { test: createFakePaymentProvider(appOrigin), live: null }, webhookSecrets: { test: webhookSecrets.test, live: null } };
  const testKey = readOptionalSecret(env['STRIPE_SECRET_KEY_TEST']);
  const liveKey = readOptionalSecret(env['STRIPE_SECRET_KEY_LIVE']);
  return {
    providers: {
      test: testKey === null ? null : createStripePaymentProvider(testKey, fetchStripe),
      live: liveKey === null ? null : createStripePaymentProvider(liveKey, fetchStripe),
    },
    webhookSecrets,
  };
}

const fetchLob = async (request: Request): Promise<Response> => fetch(request);

type LobSettings = { readonly from: PostalAddress | null; readonly testKey: string | null; readonly liveKey: string | null };

// Only deploys reach Lob: local runs keep the fakes. A Lob key counts only with our PO box to print as sender.
function readLobSettings(env: WorkerEnv, appEnv: AppEnvName): LobSettings {
  if (appEnv !== 'production') return { from: null, testKey: null, liveKey: null };
  const from = readMailFromAddress(env['MAIL_FROM_ADDRESS']);
  if (from === null) return { from, testKey: null, liveKey: null };
  return { from, testKey: readOptionalSecret(env['LOB_API_KEY_TEST']), liveKey: readOptionalSecret(env['LOB_API_KEY_LIVE']) };
}

// Test letters go to Lob with its test key, which prints nothing, where
// that key is set, else to the fake; live letters need the live key, except
// in a local run, where the fake takes them and nothing is mailed.
function readMailProvider(lob: LobSettings, appEnv: AppEnvName, deps: Parameters<typeof createFakeMailProvider>[0]): MailProvider {
  const fake = createFakeMailProvider(deps);
  if (appEnv === 'local') return routeMailByMode({ test: fake, live: createFakeMailProvider(deps, { live: true }) });
  if (lob.from === null) return routeMailByMode({ test: fake, live: null });
  const provider = createLobMailProvider({ apiKeys: { test: lob.testKey, live: lob.liveKey }, from: lob.from, fetcher: fetchLob });
  return routeMailByMode({ test: lob.testKey === null ? fake : provider, live: lob.liveKey === null ? null : provider });
}

function readAddressVerifier(lob: LobSettings, appEnv: AppEnvName): AddressVerifier | null {
  if (appEnv === 'local') return createFakeAddressVerifier();
  return lob.liveKey === null ? null : createLobAddressVerifier(lob.liveKey, fetchLob);
}

// Read when an alert is sent, so a Worker without the alert settings still
// serves every request; a missing setting is logged.
function createAlertSender(env: WorkerEnv): (code: AlertCode, ids: AlertIDs) => Promise<boolean> {
  return async (code, ids) => {
    try {
      return await sendOperatorAlert(readOperatorAlertDeps(env, { fetcher: async (request) => fetch(request), clock: systemClock }), code, ids);
    } catch (error) {
      logEvent({ level: 'error', code: 'ERR_CONFIG_INVALID', path: 'operator_alert' });
      logDebugCause(error);
      return false;
    }
  };
}

// Deploys publish the committed key sets; local runs publish the local
// vault's public halves, which pnpm setup:local writes to .dev.vars as
// RECEIPT_PUBLIC_KEYS.
function readReceiptKeySets(env: WorkerEnv, appEnv: AppEnvName): ReceiptKeySets {
  if (appEnv === 'production') return receiptKeySetsSchema.parse(committedReceiptKeys);
  const local = readOptionalSecret(env['RECEIPT_PUBLIC_KEYS']);
  if (local === null) return { live: [], test: [] };
  return receiptKeySetsSchema.parse(JSON.parse(local));
}

function readAPIDeps(env: WorkerEnv, onClose: (close: () => Promise<void>) => void): APIDeps {
  const appEnv = readAppEnvName(env['APP_ENV']);
  const database = openPostgresDatabase(readHyperdriveURL(env, 'DB_APP'));
  onClose(database.close);
  const publicDatabase = openPostgresDatabase(readHyperdriveURL(env, 'DB_PUBLIC'));
  onClose(publicDatabase.close);
  const providerDatabase = openPostgresDatabase(readHyperdriveURL(env, 'DB_PROVIDER'));
  onClose(providerDatabase.close);
  const appOrigin = readRequiredURL(env['APP_ORIGIN']);
  const assets = readBinding<Fetcher>(env, 'ASSETS', hasMethods('fetch'));
  const vault = readBinding<Fetcher>(env, 'VAULT', hasMethods('fetch'));
  const pdf = readBinding<Fetcher>(env, 'PDF', hasMethods('fetch'));
  const auth = readBinding<Fetcher>(env, 'AUTH', hasMethods('fetch'));
  const vaultClient = createVaultClient(async (request) => vault.fetch(request));
  const blobs = createR2BlobStore(readBinding(env, 'DOCUMENTS', hasMethods('get', 'put', 'delete', 'createMultipartUpload')));
  const lob = readLobSettings(env, appEnv);
  return {
    appEnv,
    database: database.database,
    publicDatabase: publicDatabase.database,
    providerDatabase: providerDatabase.database,
    payments: readPaymentsConfig(env, appEnv, appOrigin),
    deadlines: readDeadlineMarkerStore(readBinding(env, 'DEADLINES', hasMethods('get', 'put'))),
    alertOperator: createAlertSender(env),
    receiptKeySets: readReceiptKeySets(env, appEnv),
    assets: async (request) => assets.fetch(request),
    vault: vaultClient,
    pdf: createPDFWorkerClient(async (request) => pdf.fetch(request)),
    auth: async (request) => auth.fetch(request),
    blobs,
    mail: readMailProvider(lob, appEnv, { vault: vaultClient, blobs }),
    verifyAddress: readAddressVerifier(lob, appEnv),
    email: readEmailProvider(env, async (request) => fetch(request)),
    tasks: createBindingQueue<TaskMessage>(readBinding(env, 'TASKS', hasMethods('sendBatch'))),
    lobWebhookSecrets: { test: readOptionalSecret(env['LOB_WEBHOOK_SECRET_TEST']), live: readOptionalSecret(env['LOB_WEBHOOK_SECRET_LIVE']) },
    clock: systemClock,
    rateLimiter: readRateLimitBindings(env, ['RL_API_CONNECTION', 'RL_API_KEY', 'RL_API_POLLING', 'RL_SIGNER_CONNECTION', 'RL_DASHBOARD_SESSION', 'RL_PROVIDER_WEBHOOK']),
    fetcher: async (request) => fetch(request),
    queue: createBindingQueue<WebhookMessage>(readBinding(env, 'WEBHOOK_QUEUE', hasMethods('sendBatch'))),
    outboxMarker: createKVMarkerStore(readBinding(env, 'OUTBOX_STATE', hasMethods('get', 'put'))),
    origins: { app: appOrigin, files: readRequiredURL(env['FILES_ORIGIN']) },
    secrets: {
      apiKeyPepper: readRequiredSecret(env['API_KEY_PEPPER']),
      signerLinkPepper: readRequiredSecret(env['SIGNER_LINK_PEPPER']),
      signerSessionKey: readRequiredSecret(env['SIGNER_SESSION_KEY']),
      filesLinkSigningKey: readRequiredSecret(env['FILES_LINK_SIGNING_KEY']),
      pageCodePepper: readRequiredSecret(env['PAGE_CODE_PEPPER']),
      sessionPepper: readRequiredSecret(env['SESSION_PEPPER']),
    },
  };
}

type RequestDeps = { readonly deps: APIDeps };

const apiApp = createAPIApp({
  // The fetch handler below puts this request's deps on the Hono env.
  resolveDeps: (c) => (c.env as RequestDeps).deps,
});

// Runs work with this invocation's deps, closing its connections after.
async function withAPIDeps<T>(rawEnv: unknown, ctx: ExecutionContext, work: (deps: APIDeps) => Promise<T>): Promise<T> {
  const closers: (() => Promise<void>)[] = [];
  try {
    return await work(readAPIDeps(readWorkerEnv(rawEnv), (close) => closers.push(close)));
  } finally {
    ctx.waitUntil(Promise.all(closers.map(async (close) => close())));
  }
}

const apiWorker: ExportedHandler = {
  fetch: async (request, rawEnv, ctx) => withAPIDeps(rawEnv, ctx, async (deps) => apiApp.fetch(request, { deps } satisfies RequestDeps, ctx)),
  // The pfp-tasks queue, one message at a time: a letter task holds a
  // whole PDF while it posts it.
  queue: async (batch, rawEnv, ctx) => withAPIDeps(rawEnv, ctx, async (deps) => {
    for (const message of batch.messages) {
      try {
        await consumeTask(deps, message.body, message.attempts);
        message.ack();
      } catch {
        message.retry({ delaySeconds: readTaskRetryDelaySeconds(message.attempts) });
      }
    }
  }),
  scheduled: async (_controller, rawEnv, ctx) => withAPIDeps(rawEnv, ctx, async (deps) => sweepTasks(deps)),
};

// Workers require a default export (rule 5 waiver).
export default apiWorker;
