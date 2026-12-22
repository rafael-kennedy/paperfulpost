// What the deadlines Worker's hourly pass reaches. The database is opened
// only when a marker is due, so an idle pass opens no connection.
import { runInTransaction, type AppDatabase, type AppTransaction } from '@/database/database-contract';
import type { EventDeps } from '@/events/events-contract';
import type { WebhookQueue } from '@/webhooks/webhooks-contract';
import type { DeadlineStore } from '@/deadlines/deadline-store';

export type DeadlinePassDeps = EventDeps & {
  // As pfp_deadlines.
  readonly openDatabase: () => AppDatabase;
  readonly markers: DeadlineStore;
  readonly queue: WebhookQueue;
};

export async function runAsDeadlines<T>(deps: DeadlinePassDeps, work: (tx: AppTransaction) => Promise<T>): Promise<T> {
  return runInTransaction(deps.openDatabase(), { role: 'pfp_deadlines', apiKeyHMAC: null, clockOverride: deps.clock.override() }, work);
}
