// The API Worker (workers/api/wrangler.jsonc): /v1/*, and the
// signer page, its built assets and its /signer/* calls. It reaches the
// database through Hyperdrive as pfp_app (the API) and as pfp_public (the
// signer routes), and the vault, the pdf Worker and the auth Worker
// (every /auth/* request) through service bindings.
import { systemClock } from '@/clock/clock-contract';
import { openPostgresDatabase } from '@/database/database-contract';
import { createR2BlobStore } from '@/blobs/blobs-contract';
import {
  hasMethods, readAppEnvName, readBinding, readHyperdriveURL, readRequiredSecret, readRequiredURL, readWorkerEnv, type WorkerEnv,
} from '@/env/env-contract';
import { readRateLimitBindings } from '@/rate-limits/rate-limits-contract';
import type { APIDeps } from '@/api-kit/api-context';
import { createAPIApp } from '@/api/create-api-app';
import { createPDFWorkerClient } from '@/pdf-worker/pdf-worker-contract';
import { createVaultClient } from '@/vault/vault-contract';
import { createKVMarkerStore } from '@/events/events-contract';
import { createFakeMailProvider } from '@/mail/mail-contract';
import { createBindingQueue } from '@/queues/queues-contract';
import type { WebhookMessage } from '@/webhooks/webhooks-contract';

type Fetcher = { fetch: (request: Request) => Promise<Response> };

function readAPIDeps(env: WorkerEnv, onClose: (close: () => Promise<void>) => void): APIDeps {
  const appEnv = readAppEnvName(env['APP_ENV']);
  const database = openPostgresDatabase(readHyperdriveURL(env, 'DB_APP'));
  onClose(database.close);
  const publicDatabase = openPostgresDatabase(readHyperdriveURL(env, 'DB_PUBLIC'));
  onClose(publicDatabase.close);
  const assets = readBinding<Fetcher>(env, 'ASSETS', hasMethods('fetch'));
  const vault = readBinding<Fetcher>(env, 'VAULT', hasMethods('fetch'));
  const pdf = readBinding<Fetcher>(env, 'PDF', hasMethods('fetch'));
  const auth = readBinding<Fetcher>(env, 'AUTH', hasMethods('fetch'));
  const vaultClient = createVaultClient(async (request) => vault.fetch(request));
  const blobs = createR2BlobStore(readBinding(env, 'DOCUMENTS', hasMethods('get', 'put', 'delete', 'createMultipartUpload')));
  return {
    appEnv,
    database: database.database,
    publicDatabase: publicDatabase.database,
    assets: async (request) => assets.fetch(request),
    vault: vaultClient,
    pdf: createPDFWorkerClient(async (request) => pdf.fetch(request)),
    auth: async (request) => auth.fetch(request),
    blobs,
    // Test mode only: live mode will need a real mail provider.
    mail: createFakeMailProvider({ vault: vaultClient, blobs }),
    clock: systemClock,
    rateLimiter: readRateLimitBindings(env, ['RL_API_CONNECTION', 'RL_API_KEY', 'RL_API_POLLING', 'RL_SIGNER_CONNECTION', 'RL_DASHBOARD_SESSION']),
    fetcher: async (request) => fetch(request),
    queue: createBindingQueue<WebhookMessage>(readBinding(env, 'WEBHOOK_QUEUE', hasMethods('sendBatch'))),
    outboxMarker: createKVMarkerStore(readBinding(env, 'OUTBOX_STATE', hasMethods('get', 'put'))),
    origins: { app: readRequiredURL(env['APP_ORIGIN']), files: readRequiredURL(env['FILES_ORIGIN']) },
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

const apiWorker: ExportedHandler = {
  fetch: async (request, rawEnv, ctx) => {
    const closers: (() => Promise<void>)[] = [];
    try {
      const deps = readAPIDeps(readWorkerEnv(rawEnv), (close) => closers.push(close));
      return await apiApp.fetch(request, { deps } satisfies RequestDeps, ctx);
    } finally {
      ctx.waitUntil(Promise.all(closers.map(async (close) => close())));
    }
  },
};

// Workers require a default export (rule 5 waiver).
export default apiWorker;
