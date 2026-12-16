// The intake-dev Worker's deps from its env (plan 0002, unit 5p, R4-1),
// apart from its entry module so a test can read them without the wasm
// import (verify-20, V20-7). It refuses unless APP_ENV is local or test,
// read on every request and failing closed when unset, and unless its own
// origin, the one origin its POSTs may come from and the one host it
// answers (V20-6), is a local http origin.
import { createR2BlobStore } from '@/blobs/blobs-contract';
import { systemClock } from '@/clock/clock-contract';
import { openPostgresDatabase } from '@/database/database-contract';
import {
  hasMethods, readAppEnvName, readBinding, readHyperdriveURL, readRequiredSecret, readRequiredURL, type WorkerEnv,
} from '@/env/env-contract';
import { createAppError } from '@/errors/app-error';
import { createKVMarkerStore } from '@/events/events-contract';
import type { QRDecoder } from '@/intake/decode-qr-crop';
import type { IntakeDeps } from '@/intake/intake-context';
import { createPDFWorkerClient } from '@/pdf-worker/pdf-worker-contract';
import { createBindingQueue } from '@/queues/queues-contract';
import { createVaultClient } from '@/vault/vault-contract';
import type { WebhookMessage } from '@/webhooks/webhooks-contract';

type Fetcher = { fetch: (request: Request) => Promise<Response> };

const LOCAL_HOSTS = new Set(['localhost', '127.0.0.1', '[::1]']);

function readLocalOrigin(raw: unknown): string {
  const origin = new URL(readRequiredURL(raw));
  if (origin.protocol !== 'http:' || !LOCAL_HOSTS.has(origin.hostname)) throw createAppError('ERR_CONFIG_INVALID');
  return origin.origin;
}

export function readIntakeDeps(env: WorkerEnv, decodeQR: QRDecoder, onClose: (close: () => Promise<void>) => void): IntakeDeps {
  const appEnv = readAppEnvName(env['APP_ENV']);
  if (appEnv !== 'local' && appEnv !== 'test') throw createAppError('ERR_CONFIG_INVALID');
  const origin = readLocalOrigin(env['INTAKE_ORIGIN']);
  const database = openPostgresDatabase(readHyperdriveURL(env, 'DB_INTAKE_DEV'));
  onClose(database.close);
  const assets = readBinding<Fetcher>(env, 'ASSETS', hasMethods('fetch'));
  const vault = readBinding<Fetcher>(env, 'VAULT', hasMethods('fetch'));
  const pdf = readBinding<Fetcher>(env, 'PDF', hasMethods('fetch'));
  return {
    origin,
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
