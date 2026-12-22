// What the deadlines Worker's hourly pass reaches. The databases are opened
// only when a marker is due, so an idle pass opens no connection.
import { runInTransaction, type AppDatabase, type AppTransaction } from '@/database/database-contract';
import type { BlobStore } from '@/blobs/blobs-contract';
import type { EventDeps } from '@/events/events-contract';
import type { AlertIDs } from '@/ops-alerts/ops-alerts-contract';
import type { AlertCode } from '@/ops-alerts/ops-alerts-shared';
import type { WebhookQueue } from '@/webhooks/webhooks-contract';
import type { DeadlineStore } from '@/deadlines/deadline-store';

export type DeadlinePassDeps = EventDeps & {
  // As pfp_deadlines.
  readonly openDatabase: () => AppDatabase;
  // As pfp_purge, which alone deletes custody, audit and ledger rows past
  // their 7 years.
  readonly openPurgeDatabase: () => AppDatabase;
  readonly markers: DeadlineStore;
  readonly queue: WebhookQueue;
  // The documents bucket, for the objects retention deletes.
  readonly blobs: BlobStore;
  readonly alertOperator: (code: AlertCode, ids: AlertIDs) => Promise<unknown>;
};

export async function runAsDeadlines<T>(deps: DeadlinePassDeps, work: (tx: AppTransaction) => Promise<T>): Promise<T> {
  return runInTransaction(deps.openDatabase(), { role: 'pfp_deadlines', apiKeyHMAC: null, clockOverride: deps.clock.override() }, work);
}

export async function runAsPurge<T>(deps: DeadlinePassDeps, work: (tx: AppTransaction) => Promise<T>): Promise<T> {
  return runInTransaction(deps.openPurgeDatabase(), { role: 'pfp_purge', apiKeyHMAC: null, clockOverride: deps.clock.override() }, work);
}
