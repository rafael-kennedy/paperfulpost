// The deadlines Worker (workers/deadlines/wrangler.jsonc): an hourly cron
// and no route. It reaches the database through Hyperdrive as
// pfp_deadlines, which may only call the deadline_* and retention_*
// functions and touch the one request a bind function binds, and as
// pfp_purge for the custody, audit and ledger rows past 7 years; the vault
// through a service binding (event snapshots, receipt addenda); the
// DEADLINES KV namespace for its gate; OUTBOX_STATE and the webhooks queue
// so expiry and cancel events are delivered; the documents bucket for the
// objects retention deletes. With IV_MTR_CREDENTIALS set it also asks
// USPS, once a night, where returned envelopes have been seen.
import { createR2BlobStore } from '@/blobs/blobs-contract';
import { systemClock } from '@/clock/clock-contract';
import { openPostgresDatabase, type AppDatabase, type OpenDatabase } from '@/database/database-contract';
import { hasMethods, readAppEnvName, readBinding, readHyperdriveURL, readWorkerEnv, type WorkerEnv } from '@/env/env-contract';
import { toAppError } from '@/errors/app-error';
import { createKVMarkerStore } from '@/events/events-contract';
import { logDebugCause, logEvent } from '@/logging/logging-contract';
import { createBindingQueue } from '@/queues/queues-contract';
import { createWorkerAlertSender } from '@/ops-alerts/ops-alerts-contract';
import { ALERT_DEADLINES_PASS_FAILED } from '@/ops-alerts/ops-alerts-shared';
import { createVaultClient } from '@/vault/vault-contract';
import type { WebhookMessage } from '@/webhooks/webhooks-contract';
import type { DeadlinePassDeps } from '@/deadlines/deadline-pass-deps';
import { readIsolateDeadlineStore } from '@/deadlines/deadline-store';
import { runDeadlinePass } from '@/deadlines/run-deadline-pass';
import { runImbPull } from '@/deadlines/run-imb-pull';
import { createIVMTRClient, readIVMTRCredentials } from '@/postal/postal-contract';

type Fetcher = { fetch: (request: Request) => Promise<Response> };

// Opens one connection on first use and registers it for closing.
function openOnce(databaseURL: string, onClose: (close: () => Promise<void>) => void): () => AppDatabase {
  let opened: OpenDatabase | null = null;
  return () => {
    if (opened === null) {
      opened = openPostgresDatabase(databaseURL);
      onClose(opened.close);
    }
    return opened.database;
  };
}

// The nightly IV-MTR pull, dormant until IV_MTR_CREDENTIALS is set.
async function pullImbScans(env: WorkerEnv, deps: DeadlinePassDeps): Promise<void> {
  const credentials = readIVMTRCredentials(env['IV_MTR_CREDENTIALS']);
  if (credentials === null) return;
  await runImbPull({ ...deps, ivmtr: createIVMTRClient(credentials, async (request) => fetch(request)) });
}

function readDeadlinePassDeps(env: WorkerEnv, alertOperator: DeadlinePassDeps['alertOperator'], onClose: (close: () => Promise<void>) => void): DeadlinePassDeps {
  readAppEnvName(env['APP_ENV']);
  const vault = readBinding<Fetcher>(env, 'VAULT', hasMethods('fetch'));
  const markers = readIsolateDeadlineStore(readBinding(env, 'DEADLINES', hasMethods('get', 'put', 'list', 'delete')));
  return {
    openDatabase: openOnce(readHyperdriveURL(env, 'DB_DEADLINES'), onClose),
    openPurgeDatabase: openOnce(readHyperdriveURL(env, 'DB_PURGE'), onClose),
    markers,
    deadlines: markers,
    vault: createVaultClient(async (request) => vault.fetch(request)),
    queue: createBindingQueue<WebhookMessage>(readBinding(env, 'WEBHOOK_QUEUE', hasMethods('sendBatch'))),
    outboxMarker: createKVMarkerStore(readBinding(env, 'OUTBOX_STATE', hasMethods('get', 'put'))),
    blobs: createR2BlobStore(readBinding(env, 'DOCUMENTS', hasMethods('get', 'put', 'delete', 'createMultipartUpload'))),
    clock: systemClock,
    alertOperator,
  };
}

const deadlinesWorker: ExportedHandler = {
  scheduled: async (_controller, rawEnv, ctx) => {
    const closers: (() => Promise<void>)[] = [];
    const env = readWorkerEnv(rawEnv);
    const alertOperator = createWorkerAlertSender(env);
    try {
      const deps = readDeadlinePassDeps(env, alertOperator, (close) => closers.push(close));
      await runDeadlinePass(deps);
      await pullImbScans(env, deps);
    } catch (error) {
      logEvent({ level: 'error', code: toAppError(error).code, queue: 'deadlines' });
      logDebugCause(error);
      await alertOperator(ALERT_DEADLINES_PASS_FAILED, {});
      throw error;
    } finally {
      ctx.waitUntil(Promise.all(closers.map(async (close) => close())));
    }
  },
};

// Workers require a default export (rule 5 waiver).
export default deadlinesWorker;
