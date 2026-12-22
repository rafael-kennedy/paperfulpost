// The webhooks Worker (workers/webhooks/wrangler.jsonc):
// the queue consumer and the every-minute sweeper. No route. It reaches the
// database through Hyperdrive as pfp_queue_webhooks, which has no table
// grants, only the outbox and delivery functions; the vault through
// a service binding (snapshots and signatures); KV for the idle gate; and
// endpoints through the fetch guard. The connection is opened only when a
// step needs the database, so a sweep with the gate closed opens none.
import { systemClock } from '@/clock/clock-contract';
import { openPostgresDatabase, type OpenDatabase } from '@/database/database-contract';
import {
  hasMethods, readAppEnvName, readBinding, readHyperdriveURL, readRequiredSecret, readRequiredURL, readWorkerEnv, type WorkerEnv,
} from '@/env/env-contract';
import { createAppError } from '@/errors/app-error';
import { createKVMarkerStore } from '@/events/events-contract';
import { createBindingQueue } from '@/queues/queues-contract';
import { createWorkerAlertSender } from '@/ops-alerts/ops-alerts-contract';
import { createRelayClient } from '@/relay/relay-contract';
import { logDebugCause, logEvent } from '@/logging/logging-contract';
import { createVaultClient } from '@/vault/vault-contract';
import { handleDeadLetter } from '@/webhooks/handle-dead-letter';
import { handleWebhookMessage } from '@/webhooks/handle-webhook-message';
import { sweepOutbox } from '@/webhooks/sweep-outbox';
import type { WebhookDeps } from '@/webhooks/webhook-deps';
import { WEBHOOK_DEAD_LETTER_QUEUE_NAME, WEBHOOK_QUEUE_NAME, type WebhookMessage } from '@/webhooks/webhooks-contract';

type Fetcher = { fetch: (request: Request) => Promise<Response> };

// A crashed attempt's claim is taken again after 2 minutes; redelivery
// waits a little longer than that. After WEBHOOK_MAX_CRASH_RETRIES
// (wrangler.jsonc max_retries) Queues moves the message to the dead-letter
// queue, which this Worker also consumes.
const RETRY_AFTER_CRASH_SECONDS = 150;

// Local development only (APP_ENV local): every delivery goes to the local
// receiver (scripts/webhook-receiver.ts) at its path, after the fetch guard
// has checked the endpoint's own URL, so nothing leaves the machine. A
// deployed Worker refuses the setting.
function readFetcher(env: WorkerEnv): (request: Request) => Promise<Response> {
  const receiver = env['DEV_WEBHOOK_RECEIVER_ORIGIN'];
  if (receiver === undefined) return async (request) => fetch(request);
  if (readAppEnvName(env['APP_ENV']) !== 'local') throw createAppError('ERR_CONFIG_INVALID');
  const origin = readRequiredURL(receiver);
  return async (request) => {
    const url = new URL(request.url);
    return fetch(new Request(`${origin}${url.pathname}${url.search}`, request));
  };
}

function readRelay(env: WorkerEnv, fetcher: (request: Request) => Promise<Response>): WebhookDeps['relay'] {
  const relayURL = env['STATIC_IP_RELAY_URL'];
  if (relayURL === undefined) return null;
  return createRelayClient({ relayURL: readRequiredURL(relayURL), sharedSecret: readRequiredSecret(env['STATIC_IP_RELAY_SECRET']), fetcher });
}

function readWebhookDeps(env: WorkerEnv, onClose: (close: () => Promise<void>) => void): WebhookDeps {
  readAppEnvName(env['APP_ENV']);
  const vault = readBinding<Fetcher>(env, 'VAULT', hasMethods('fetch'));
  const databaseURL = readHyperdriveURL(env, 'DB_QUEUE');
  let opened: OpenDatabase | null = null;
  const fetcher = readFetcher(env);
  return {
    openDatabase: () => {
      if (opened === null) {
        opened = openPostgresDatabase(databaseURL);
        onClose(opened.close);
      }
      return opened.database;
    },
    vault: createVaultClient(async (request) => vault.fetch(request)),
    queue: createBindingQueue<WebhookMessage>(readBinding(env, 'WEBHOOK_QUEUE', hasMethods('sendBatch'))),
    outboxMarker: createKVMarkerStore(readBinding(env, 'OUTBOX_STATE', hasMethods('get', 'put'))),
    clock: systemClock,
    alertOperator: createWorkerAlertSender(env),
    fetcher,
    ownHosts: [new URL(readRequiredURL(env['APP_ORIGIN'])).hostname, new URL(readRequiredURL(env['FILES_ORIGIN'])).hostname],
    relay: readRelay(env, fetcher),
  };
}

type QueueMessage = { readonly body: unknown; readonly ack: () => void; readonly retry: (options?: { delaySeconds?: number }) => void };

async function runWithDeps(rawEnv: unknown, ctx: { waitUntil: (promise: Promise<unknown>) => void }, work: (deps: WebhookDeps) => Promise<void>): Promise<void> {
  const closers: (() => Promise<void>)[] = [];
  try {
    await work(readWebhookDeps(readWorkerEnv(rawEnv), (close) => closers.push(close)));
  } finally {
    ctx.waitUntil(Promise.all(closers.map(async (close) => close())));
  }
}

const webhooksWorker: ExportedHandler = {
  queue: async (batch, rawEnv, ctx) => {
    const deadLetter = batch.queue === WEBHOOK_DEAD_LETTER_QUEUE_NAME;
    const handleBody = deadLetter ? handleDeadLetter : handleWebhookMessage;
    await runWithDeps(rawEnv, ctx, async (deps) => {
      for (const message of batch.messages as readonly QueueMessage[]) {
        try {
          await handleBody(deps, message.body);
          message.ack();
        } catch (error) {
          logEvent({ level: 'error', code: 'ERR_INTERNAL', queue: deadLetter ? WEBHOOK_DEAD_LETTER_QUEUE_NAME : WEBHOOK_QUEUE_NAME });
          logDebugCause(error);
          message.retry({ delaySeconds: RETRY_AFTER_CRASH_SECONDS });
        }
      }
    });
  },
  scheduled: async (_controller, rawEnv, ctx) => {
    await runWithDeps(rawEnv, ctx, async (deps) => {
      await sweepOutbox(deps);
    });
  },
};

// Workers require a default export (rule 5 waiver).
export default webhooksWorker;
