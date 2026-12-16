// Fans one outbox row out to its endpoints (plan 0002, unit 4, R1-17,
// R3-7). In one transaction as pfp_queue_webhooks: outbox_targets lists the
// event's endpoints (its own account and mode, at most 16), and
// delivery_record inserts one delivery row per endpoint under the unique
// (outbox ID, endpoint ID) constraint, returning null for a row that
// already exists. Only new rows get a first-attempt message, sent after
// the commit, so two copies of one outbox message record and send each
// delivery once. Rows recorded but never sent (the consumer died between
// commit and send) are sent by the next pass, a minute or more later. The
// outbox row is marked dispatched only after the sends, so a failed send
// leaves it for the sweeper. With no endpoints it is marked dispatched at
// once and never swept again.
import { sql } from 'drizzle-orm';
import { z } from 'zod';
import { queryRows, runInTransaction, type AppTransaction } from '@/database/database-contract';
import { enqueueFirstAttempts } from '@/webhooks/webhooks-contract';
import type { WebhookDeps } from '@/webhooks/webhook-deps';

const targetSchema = z.object({ endpoint_id: z.string() });
const recordedSchema = z.object({ id: z.uuid().nullable() });
const idSchema = z.object({ id: z.uuid() });

async function runAsQueue<T>(deps: WebhookDeps, work: (tx: AppTransaction) => Promise<T>): Promise<T> {
  return runInTransaction(deps.openDatabase(), { role: 'pfp_queue_webhooks', apiKeyHMAC: null, clockOverride: deps.clock.override() }, work);
}

async function recordDeliveries(tx: AppTransaction, outboxID: string): Promise<string[]> {
  const targets = (await queryRows(tx, sql`select endpoint_id from outbox_targets(${outboxID}::uuid)`)).map((row) => targetSchema.parse(row).endpoint_id);
  const recorded: string[] = [];
  for (const endpointID of targets) {
    const row = recordedSchema.parse((await queryRows(tx, sql`select delivery_record(${outboxID}::uuid, ${endpointID}) as id`))[0]);
    if (row.id !== null) recorded.push(row.id);
  }
  const unsent = (await queryRows(tx, sql`select id from outbox_unsent_deliveries(${outboxID}::uuid) as id`)).map((row) => idSchema.parse(row).id);
  return [...recorded, ...unsent.filter((id) => !recorded.includes(id))];
}

export async function dispatchOutbox(deps: WebhookDeps, outboxID: string): Promise<void> {
  const toSend = await runAsQueue(deps, async (tx) => recordDeliveries(tx, outboxID));
  await enqueueFirstAttempts(deps.queue, toSend);
  await runAsQueue(deps, async (tx) => tx.execute(sql`select outbox_mark_dispatched(${outboxID}::uuid)`));
}
