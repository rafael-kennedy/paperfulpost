// Plan 0002 Tests, Events and webhooks (unit 4): polling with
// starting_after reads every event once, in order, an event held above
// the horizon for over a minute is logged (verify-34, V34-4), the lower
// bound in log order hides no retained event (verify-35, V35-3), and resend
// sends an event again to its endpoints as they are now. The expired-rows
// scan (V34-5) is tested on Postgres 16 in the concurrency suite: PGlite's
// newer index scans skip ahead and never show it.
import { describe, expect, it, vi } from 'vitest';
import { seedAccount, seedPriceList, type SeededAccount } from '@/seed/scenarios/scenario-builders';
import { startScenario } from '@/test-utils/scenario';
import { useTestApp } from '@/test-utils/setup-app';
import { createTestClient, type TestClient } from '@/test-utils/test-client';
import { createRequestThroughAPI, registerReceiver } from '@/test-utils/webhook-fixtures';

const app = useTestApp();

async function arrange(seed: number): Promise<{ account: SeededAccount; client: TestClient }> {
  const context = startScenario(app, seed);
  await seedPriceList(context);
  const account = await seedAccount(context);
  return { account, client: createTestClient(app, account.testKey.raw) };
}

describe('GET /v1/events', () => {
  it('returns every event once, in order, across 3 pages with starting_after', async () => {
    const { client } = await arrange(431);
    // Five events written in the same instant, and two more after them.
    for (let index = 0; index < 5; index += 1) await createRequestThroughAPI(client, { metadata: { n: String(index) } });
    const first = await createRequestThroughAPI(client);
    await client.post(`/v1/signature_requests/${first}/cancel`);
    const expected = (await app.sql<{ id: string }>('select id from events order by transaction_id, created_at, id')).map((row) => row.id);
    expect(expected).toHaveLength(7);

    const seen: string[] = [];
    let after: string | undefined;
    for (let page = 0; page < 3; page += 1) {
      const response = await client.get(`/v1/events?limit=3${after === undefined ? '' : `&starting_after=${after}`}`);
      expect(response.status).toBe(200);
      const ids = (response.body['data'] as { id: string }[]).map((event) => event.id);
      seen.push(...ids);
      after = ids.at(-1);
      expect(response.body['has_more']).toBe(page < 2);
    }
    expect(seen).toEqual(expected);
    // Polling again from the last one seen finds nothing new.
    expect((await client.get(`/v1/events?starting_after=${String(after)}`)).body['data']).toEqual([]);
  });
});

describe('GET /v1/events and the horizon', () => {
  it('logs how long an event has waited above the horizon, past a minute', async () => {
    const { client } = await arrange(434);
    await createRequestThroughAPI(client);
    // As if a transaction that began before this event's is still open: the
    // event's ID is put above the oldest running one.
    await app.sql(`update events set transaction_id = (pg_current_xact_id()::text::bigint + 1000)::text::xid8, created_at = $1`,
      [new Date(app.clock.now().getTime() - 5 * 60 * 1000).toISOString()]);
    const lines: unknown[] = [];
    const spy = vi.spyOn(console, 'log').mockImplementation((line: unknown) => {
      lines.push(line);
    });
    try {
      const response = await client.get('/v1/events');
      expect(response.body['data']).toEqual([]);
    } finally {
      spy.mockRestore();
    }
    expect(lines).toEqual([JSON.stringify({ level: 'info', metric: 'METRIC_EVENTS_HORIZON_HELD', seconds: 300 })]);
  });
});

// The list's lower bound (verify-35, V35-3): the transaction ID of the
// newest event a day before the 30-day window. Breaks when the bound moves
// inside the window (it would hide an event of an earlier transaction) or
// becomes strict (it would hide a retained event written by the same
// transaction as the bound event, as a backfill or bulk import does).
describe('GET /v1/events and its lower bound', () => {
  const DAY_MS = 24 * 60 * 60 * 1000;

  // One statement, so one transaction: an event per age in days.
  async function insertEvents(account: SeededAccount, label: string, ages: readonly number[]): Promise<void> {
    const now = app.clock.now().getTime();
    await app.sql(`insert into events (id, account_id, mode, type, object_id, api_version, created_at)
      select 'evt_' || $2 || n, $1, 'test', 'signature_request.created', 'sr_' || $2 || n, '2027-01-15', created
      from unnest($3::timestamptz[]) with ordinality as aged(created, n)`,
    [account.accountID, label, ages.map((age) => new Date(now - age * DAY_MS).toISOString())]);
  }

  async function listIDs(client: TestClient): Promise<string[]> {
    const response = await client.get('/v1/events');
    expect(response.status).toBe(200);
    return (response.body['data'] as { id: string }[]).map((event) => event.id);
  }

  it('lists events 29.5 and 28.5 days old, each written after one 31.5 days old', async () => {
    const { account, client } = await arrange(435);
    await insertEvents(account, 'expired', [31.5]);
    await insertEvents(account, 'older', [29.5]);
    await insertEvents(account, 'newer', [28.5]);
    expect(await listIDs(client)).toEqual(['evt_older1', 'evt_newer1']);
  });

  it('lists a retained event written by the same transaction as the bound event', async () => {
    const { account, client } = await arrange(436);
    await insertEvents(account, 'shared', [31.5, 29.5]);
    expect(await listIDs(client)).toEqual(['evt_shared2']);
  });
});

describe('POST /v1/events/{id}/resend', () => {
  it('sends a delivered event again with the same webhook-id, and to an endpoint added since', async () => {
    const { client } = await arrange(432);
    const receiver = await registerReceiver(app, client, { url: 'https://hooks.caller-fixture.net/resend' });
    await createRequestThroughAPI(client);
    await app.webhooks.drain();
    const eventID = String(receiver.received[0]?.json['id']);
    const later = await registerReceiver(app, client, { url: 'https://hooks.caller-fixture.net/later' });

    const response = await client.post(`/v1/events/${eventID}/resend`);
    expect([response.status, response.body['id']]).toEqual([202, eventID]);
    await app.webhooks.drain();
    expect(receiver.received.map((delivery) => delivery.headers.get('webhook-id'))).toEqual([eventID, eventID]);
    expect(later.received.map((delivery) => delivery.json['id'])).toEqual([eventID]);
  });

  it('leaves a delivery that is between retries to its schedule', async () => {
    const { client } = await arrange(433);
    const receiver = await registerReceiver(app, client, { url: 'https://hooks.caller-fixture.net/flaky' });
    receiver.status = 500;
    await createRequestThroughAPI(client);
    await app.webhooks.drain();
    const eventID = String(receiver.received[0]?.json['id']);
    expect((await client.post(`/v1/events/${eventID}/resend`)).status).toBe(202);
    await app.webhooks.drain();
    expect(receiver.received).toHaveLength(1);
    expect(app.webhooks.queue.pending).toHaveLength(1);
  });
});
