// Plan 0002 Tests (R2-6, R3-7): the queue role works only through four
// functions, which never pair one account's or mode's event with another's
// endpoint, record each delivery once, and re-enqueue only rows that are
// both undispatched and more than 5 minutes old. Unit 4 adds the consumer
// and sweeper tests on top.
import { describe, expect, it } from 'vitest';
import { MINUTE } from '@/clock/clock-contract';
import type { Mode } from '@/accounts/accounts-shared';
import { eventOutboxTable, eventsTable } from '@/events/events-schema';
import { generateEvent, generateOutboxRow } from '@/events/generate-event';
import { insertGeneratedRow } from '@/seed/insert-generated-row';
import { seedAccount, seedRequest, seedWebhookEndpoint, type ScenarioContext, type SeededAccount } from '@/seed/scenarios/scenario-builders';
import { useTestApp } from '@/test-utils/setup-app';
import { startScenario } from '@/test-utils/scenario';

const app = useTestApp();

async function queue(text: string, params: unknown[] = []) {
  return app.callAs({ role: 'pfp_queue_webhooks', text, params, commit: true });
}

async function seedOutbox(context: ScenarioContext, account: SeededAccount, options: { mode: Mode; enqueuedAt?: Date; webhookEndpointID?: string }): Promise<string> {
  const overrides = { webhookEndpointID: options.webhookEndpointID ?? null };
  const request = await seedRequest(context, account, { status: 'awaiting_signer', mode: options.mode, overrides });
  const event = generateEvent({ accountID: account.accountID, mode: options.mode, requestID: request.requestID, type: 'signature_request.updated' }, context.rng);
  await insertGeneratedRow(context.sql, eventsTable, event);
  const enqueuedAt = options.enqueuedAt ?? context.now;
  const outbox = generateOutboxRow({ accountID: account.accountID, mode: options.mode, eventID: event.id, createdAt: enqueuedAt, enqueuedAt, dispatchedAt: null }, context.rng);
  await insertGeneratedRow(context.sql, eventOutboxTable, outbox);
  return outbox.id;
}

describe('webhook delivery functions', () => {
  it("targets only the event's own account and mode, and refuses any other pairing", async () => {
    const context = startScenario(app, 5);
    const a = await seedAccount(context);
    const b = await seedAccount(context);
    const endpoints = {
      aTest: await seedWebhookEndpoint(context, { accountID: a.accountID, mode: 'test' }),
      aLive: await seedWebhookEndpoint(context, { accountID: a.accountID, mode: 'live' }),
      bTest: await seedWebhookEndpoint(context, { accountID: b.accountID, mode: 'test' }),
      bLive: await seedWebhookEndpoint(context, { accountID: b.accountID, mode: 'live' }),
    };
    const outboxID = await seedOutbox(context, a, { mode: 'test' });
    const targets = await queue('select endpoint_id from outbox_targets($1)', [outboxID]);
    expect(targets.rows).toEqual([{ endpoint_id: endpoints.aTest.endpointID }]);
    for (const other of [endpoints.aLive, endpoints.bTest, endpoints.bLive]) {
      expect((await queue('select delivery_record($1, $2)', [outboxID, other.endpointID])).code).toBe('ERR_DELIVERY_ACCOUNT_MISMATCH');
    }
    const first = await queue('select delivery_record($1, $2) as id', [outboxID, endpoints.aTest.endpointID]);
    expect(first.rows[0]?.['id']).toEqual(expect.any(String));
    // The same outbox message handled twice records, and so sends, nothing more.
    const second = await queue('select delivery_record($1, $2) as id', [outboxID, endpoints.aTest.endpointID]);
    expect(second.rows).toEqual([{ id: null }]);
    const rows = await app.sql<{ account_id: string; endpoint_id: string }>('select account_id, endpoint_id from webhook_deliveries');
    expect(rows).toEqual([{ account_id: a.accountID, endpoint_id: endpoints.aTest.endpointID }]);
  });

  it("fans out to every matching endpoint, and only to the request's named endpoint when it has one", async () => {
    const context = startScenario(app, 7);
    const a = await seedAccount(context);
    const first = await seedWebhookEndpoint(context, { accountID: a.accountID, mode: 'test' });
    const second = await seedWebhookEndpoint(context, { accountID: a.accountID, mode: 'test' });
    const both = [first.endpointID, second.endpointID].sort().map((id) => ({ endpoint_id: id }));
    const unnamed = await seedOutbox(context, a, { mode: 'test' });
    expect((await queue('select endpoint_id from outbox_targets($1)', [unnamed])).rows).toEqual(both);
    const named = await seedOutbox(context, a, { mode: 'test', webhookEndpointID: second.endpointID });
    expect((await queue('select endpoint_id from outbox_targets($1)', [named])).rows).toEqual([{ endpoint_id: second.endpointID }]);
  });

  it('re-enqueues undispatched rows older than 5 minutes, oldest first, 500 at most, and never a fresh or dispatched one', async () => {
    const context = startScenario(app, 6);
    const account = await seedAccount(context);
    const now = app.clock.now().getTime();
    const fresh = await seedOutbox(context, account, { mode: 'test', enqueuedAt: new Date(now - 2 * MINUTE) });
    const dispatched = await seedOutbox(context, account, { mode: 'test', enqueuedAt: new Date(now - 60 * MINUTE) });
    await queue('select outbox_mark_dispatched($1)', [dispatched]);
    const event = (await app.sql<{ id: string }>('select event_id as id from event_outbox where id = $1', [fresh]))[0]?.id ?? '';
    // 600 stale rows of one event's copies are enough to cross the cap.
    await app.sql(`
      insert into events (id, account_id, mode, type, object_id, snapshot_sealed, api_version, created_at)
      select 'evt_bulk' || g, account_id, mode, type, object_id, snapshot_sealed, api_version, created_at from events, generate_series(1, 600) g where id = $1`, [event]);
    await app.sql(`
      insert into event_outbox (event_id, account_id, mode, created_at, enqueued_at)
      select 'evt_bulk' || g, $1, 'test', $2::timestamptz - (g || ' minutes')::interval - interval '10 minutes', $2::timestamptz - (g || ' minutes')::interval - interval '10 minutes'
      from generate_series(1, 600) g`, [account.accountID, new Date(now).toISOString()]);
    const sweep = async (): Promise<string[]> => {
      const run = await queue('select outbox_pending(1000) as id');
      expect(run.code).toBeNull();
      const events = await app.sql<{ event_id: string }>('select event_id from event_outbox where id = any($1::uuid[])', [run.rows.map((row) => String(row['id']))]);
      return events.map((row) => row.event_id);
    };
    const firstRun = new Set(await sweep());
    expect(firstRun.size).toBe(500);
    // Oldest first: the 500 oldest are bulk rows 101 to 600.
    expect(firstRun.has('evt_bulk600') && firstRun.has('evt_bulk101') && !firstRun.has('evt_bulk100')).toBe(true);
    const secondRun = await sweep();
    expect(secondRun).toHaveLength(100);
    expect(secondRun.every((id) => id.startsWith('evt_bulk'))).toBe(true);
    expect(await sweep()).toEqual([]);
  });

  it('gives the queue role no table at all', async () => {
    const tables = await app.sql<{ name: string }>(`
      select c.relname as name from pg_class c join pg_namespace n on n.oid = c.relnamespace
      where n.nspname = 'public' and c.relkind = 'r' and has_table_privilege('pfp_queue_webhooks', c.oid, 'select, insert, update, delete')`);
    expect(tables).toEqual([]);
  });
});
