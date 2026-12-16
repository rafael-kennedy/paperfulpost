// The intake-dev Worker (workers/intake-dev/wrangler.jsonc; plan 0002,
// unit 5p, R4-1). Local only: its config has no env.production block and
// no route, no other config names it, and it refuses to start unless
// APP_ENV is local or test. It reaches the database as pfp_intake_dev
// through a local-only login, the vault and the pdf Worker through service
// bindings, R2 and the outbox KV shared with the API's local state, and
// the webhooks queue as a producer.
import zxingReaderWasm from 'zxing-wasm/reader/zxing_reader.wasm';
import { createR2BlobStore } from '@/blobs/blobs-contract';
import { systemClock } from '@/clock/clock-contract';
import { openPostgresDatabase } from '@/database/database-contract';
import {
  hasMethods, readAppEnvName, readBinding, readHyperdriveURL, readRequiredSecret, readWorkerEnv, type WorkerEnv,
} from '@/env/env-contract';
import { createAppError } from '@/errors/app-error';
import { createKVMarkerStore } from '@/events/events-contract';
import { createIntakeDevApp } from '@/intake/create-intake-dev-app';
import { compiledModuleOverrides, createQRDecoder } from '@/intake/decode-qr-crop';
import type { IntakeDeps } from '@/intake/intake-context';
import { createPDFWorkerClient } from '@/pdf-worker/pdf-worker-contract';
import { createBindingQueue } from '@/queues/queues-contract';
import { createVaultClient } from '@/vault/vault-contract';
import type { WebhookMessage } from '@/webhooks/webhooks-contract';

type Fetcher = { fetch: (request: Request) => Promise<Response> };

// Wrangler bundles a .wasm import as a compiled module; the package's
// types call it a path, so it is checked here.
function readReaderModule(): WebAssembly.Module {
  const imported: unknown = zxingReaderWasm;
  if (!(imported instanceof WebAssembly.Module)) throw createAppError('ERR_CONFIG_INVALID');
  return imported;
}

const decodeQR = createQRDecoder(compiledModuleOverrides(readReaderModule()));

function readIntakeDeps(env: WorkerEnv, onClose: (close: () => Promise<void>) => void): IntakeDeps {
  const appEnv = readAppEnvName(env['APP_ENV']);
  if (appEnv !== 'local' && appEnv !== 'test') throw createAppError('ERR_CONFIG_INVALID');
  const database = openPostgresDatabase(readHyperdriveURL(env, 'DB_INTAKE_DEV'));
  onClose(database.close);
  const assets = readBinding<Fetcher>(env, 'ASSETS', hasMethods('fetch'));
  const vault = readBinding<Fetcher>(env, 'VAULT', hasMethods('fetch'));
  const pdf = readBinding<Fetcher>(env, 'PDF', hasMethods('fetch'));
  return {
    database: database.database,
    vault: createVaultClient(async (request) => vault.fetch(request)),
    pdf: createPDFWorkerClient(async (request) => pdf.fetch(request)),
    blobs: createR2BlobStore(readBinding(env, 'DOCUMENTS', hasMethods('get', 'put', 'delete', 'list'))),
    clock: systemClock,
    queue: createBindingQueue<WebhookMessage>(readBinding(env, 'WEBHOOK_QUEUE', hasMethods('sendBatch'))),
    outboxMarker: createKVMarkerStore(readBinding(env, 'OUTBOX_STATE', hasMethods('get', 'put'))),
    decodeQR,
    secrets: { pageCodePepper: readRequiredSecret(env['PAGE_CODE_PEPPER']) },
    assets: async (request) => assets.fetch(request),
  };
}

type RequestDeps = { readonly deps: IntakeDeps };

const intakeApp = createIntakeDevApp({
  // The fetch handler below puts this request's deps on the Hono env.
  resolveDeps: (c) => (c.env as RequestDeps).deps,
});

const intakeDevWorker: ExportedHandler = {
  fetch: async (request, rawEnv, ctx) => {
    const closers: (() => Promise<void>)[] = [];
    try {
      const deps = readIntakeDeps(readWorkerEnv(rawEnv), (close) => closers.push(close));
      return await intakeApp.fetch(request, { deps } satisfies RequestDeps, ctx);
    } finally {
      ctx.waitUntil(Promise.all(closers.map(async (close) => close())));
    }
  },
};

// Workers require a default export (rule 5 waiver).
export default intakeDevWorker;
