// The cron sweeper (plan 0002, unit 4, R2-1, R3-8), every minute. It reads
// one KV key and nothing else unless a state change happened in the last
// 15 minutes: Neon suspends after 5 idle minutes, and a sweeper that
// queried on every tick would keep it awake and billing forever. Inside
// the window it re-enqueues up to 500 undispatched outbox rows whose last
// enqueue is more than 5 minutes old, oldest first (outbox_pending moves
// their enqueued_at to now), so an enqueue lost after commit is sent again
// about 3 times before the window closes. The sends happen inside the
// transaction: if they fail, the rows keep their old enqueued_at and the
// next tick tries again.
import { sql } from 'drizzle-orm';
import { z } from 'zod';
import { queryRows, runInTransaction } from '@/database/database-contract';
import { readOutboxMarker, SWEEP_WINDOW_MS } from '@/events/events-contract';
import type { WebhookDeps } from '@/webhooks/webhook-deps';

export const SWEEP_BATCH = 500;

const idSchema = z.object({ id: z.uuid() });

// Returns how many rows were re-enqueued, or null when the gate was closed
// and the database was not touched.
export async function sweepOutbox(deps: WebhookDeps): Promise<number | null> {
  const last = await readOutboxMarker(deps.outboxMarker);
  if (last === null || deps.clock.now().getTime() - last.getTime() > SWEEP_WINDOW_MS) return null;
  const options = { role: 'pfp_queue_webhooks', apiKeyHMAC: null, clockOverride: deps.clock.override() } as const;
  return runInTransaction(deps.openDatabase(), options, async (tx) => {
    const ids = (await queryRows(tx, sql`select outbox_pending(${SWEEP_BATCH}) as id`)).map((row) => idSchema.parse(row).id);
    await deps.queue.sendBatch(ids.map((outboxID) => ({ body: { kind: 'outbox', outboxID } })));
    return ids.length;
  });
}
