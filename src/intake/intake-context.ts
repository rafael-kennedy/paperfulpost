// The intake-dev Worker's dependencies and its one way into the database:
// a transaction as pfp_intake_dev with pfp.intake_id set to the intake it
// works on, which intake-functions.sql honors only for that role.
import { sql } from 'drizzle-orm';
import type { BlobStore } from '@/blobs/blobs-contract';
import type { Clock } from '@/clock/clock-contract';
import { runInTransaction, type AppDatabase, type AppTransaction } from '@/database/database-contract';
import type { MarkerStore } from '@/events/events-contract';
import type { QRDecoder } from '@/intake/decode-qr-crop';
import type { PDFWorkerClient } from '@/pdf-worker/pdf-worker-contract';
import type { VaultClient } from '@/vault/vault-contract';
import type { WebhookQueue } from '@/webhooks/webhooks-contract';

export type IntakeDeps = {
  // The Worker's own origin (http://localhost:8788): the only Origin its
  // POSTs are taken from and the only host it answers (verify-20, V20-6).
  readonly origin: string;
  // Connected as pfp_intake_dev_login, local only.
  readonly database: AppDatabase;
  readonly vault: VaultClient;
  readonly pdf: PDFWorkerClient;
  readonly blobs: BlobStore;
  readonly clock: Clock;
  readonly queue: WebhookQueue;
  readonly outboxMarker: MarkerStore;
  readonly decodeQR: QRDecoder;
  readonly secrets: { readonly pageCodePepper: string };
  // The built page and renderer (Vite's dist-intake/), by path.
  readonly assets: (request: Request) => Promise<Response>;
};

export async function runIntakeTransaction<T>(deps: IntakeDeps, intakeID: string | null, work: (tx: AppTransaction) => Promise<T>): Promise<T> {
  return runInTransaction(deps.database, { role: 'pfp_intake_dev', apiKeyHMAC: null, clockOverride: deps.clock.override() }, async (tx) => {
    await tx.execute(sql`select set_config('pfp.intake_id', ${intakeID ?? ''}, true)`);
    return work(tx);
  });
}
