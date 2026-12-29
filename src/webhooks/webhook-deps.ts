// What the webhooks Worker's queue consumer and sweeper reach. The database
// is opened only when a step needs it, so a sweep that finds the KV gate
// closed opens no connection at all.
import type { Clock } from '@/clock/clock-contract';
import { runInTransaction, type AppDatabase, type AppTransaction } from '@/database/database-contract';
import type { MarkerStore } from '@/events/events-contract';
import type { AlertIDs } from '@/ops-alerts/ops-alerts-contract';
import type { AlertCode } from '@/ops-alerts/ops-alerts-shared';
import type { RelayClient } from '@/relay/relay-contract';
import type { VaultClient } from '@/vault/vault-contract';
import type { WebhookQueue } from '@/webhooks/webhooks-contract';

export type WebhookDeps = {
  readonly openDatabase: () => AppDatabase;
  readonly vault: VaultClient;
  readonly queue: WebhookQueue;
  readonly outboxMarker: MarkerStore;
  readonly clock: Clock;
  readonly alertOperator: (code: AlertCode, ids: AlertIDs) => Promise<unknown>;
  // Outbound fetch for endpoint URLs, always through the fetch guard.
  readonly fetcher: (request: Request) => Promise<Response>;
  // The fetch guard refuses these hosts besides paperfulpost.com.
  readonly ownHosts: readonly string[];
  // The static IP relay; null until the add-on has a relay host.
  readonly relay: RelayClient | null;
};

// Every webhook step runs as the queue's own role, on the Worker's clock.
export async function runAsQueue<T>(deps: WebhookDeps, work: (tx: AppTransaction) => Promise<T>): Promise<T> {
  return runInTransaction(deps.openDatabase(), { role: 'pfp_queue_webhooks', apiKeyHMAC: null, clockOverride: deps.clock.override() }, work);
}
