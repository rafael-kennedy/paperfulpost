// Plan 0002 Tests, Events and webhooks (unit 4, R2-1, R3-7, R3-8): the
// sweeper sends no query while the KV marker says nothing changed for 15
// minutes, and delivers an event whose enqueue failed after commit.
import { describe, expect, it } from 'vitest';
import { MINUTE } from '@/clock/clock-contract';
import { OUTBOX_MARKER_KEY } from '@/events/events-contract';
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

function advance(ms: number): void {
  app.clock.set(new Date(app.clock.now().getTime() + ms));
}

describe('idle sweeper', () => {
  it('sends zero queries when the marker is absent or older than 15 minutes, and queries inside the window', async () => {
    expect(await app.webhooks.sweep()).toBeNull();
    expect(app.webhooks.queries.count).toBe(0);
    expect(app.webhooks.outboxMarker.counts.reads).toBe(1);

    app.webhooks.outboxMarker.values.set(OUTBOX_MARKER_KEY, new Date(app.clock.now().getTime() - 16 * MINUTE).toISOString());
    for (let tick = 0; tick < 5; tick += 1) expect(await app.webhooks.sweep()).toBeNull();
    expect(app.webhooks.queries.count).toBe(0);
    expect(app.webhooks.queue.pending).toEqual([]);

    app.webhooks.outboxMarker.values.set(OUTBOX_MARKER_KEY, new Date(app.clock.now().getTime() - 14 * MINUTE).toISOString());
    expect(await app.webhooks.sweep()).toBe(0);
    expect(app.webhooks.queries.count).toBeGreaterThan(0);
  });

  it('writes the marker at most once a minute, and stops querying 15 minutes after the last change', async () => {
    const { client } = await arrange(411);
    await createRequestThroughAPI(client);
    await createRequestThroughAPI(client);
    expect(app.webhooks.outboxMarker.counts.writes).toBe(1);
    advance(MINUTE);
    await createRequestThroughAPI(client);
    expect(app.webhooks.outboxMarker.counts.writes).toBe(2);
    await app.webhooks.drain();
    advance(15 * MINUTE + 1);
    app.webhooks.queries.count = 0;
    expect(await app.webhooks.sweep()).toBeNull();
    expect(app.webhooks.queries.count).toBe(0);
  });
});

describe('outbox recovery', () => {
  it('delivers an event whose enqueue failed after commit, once the row is 5 minutes old, and never re-sends a fresh one', async () => {
    const { client } = await arrange(412);
    const receiver = await registerReceiver(app, client, { url: 'https://hooks.caller-fixture.net/late' });
    app.webhooks.queue.failNext(1);
    await createRequestThroughAPI(client);
    expect(app.webhooks.queue.pending).toEqual([]);
    // Enqueued (attempted) 2 minutes ago: not yet re-sent.
    advance(2 * MINUTE);
    expect(await app.webhooks.sweep()).toBe(0);
    advance(4 * MINUTE);
    expect(await app.webhooks.sweep()).toBe(1);
    await app.webhooks.drain();
    expect(receiver.received.map((delivery) => delivery.json['type'])).toEqual(['signature_request.created']);
    expect(await app.sql('select dispatched_at is not null as dispatched from event_outbox')).toEqual([{ dispatched: true }]);
    advance(6 * MINUTE);
    expect(await app.webhooks.sweep()).toBe(0);
    await app.webhooks.drain();
    expect(receiver.received).toHaveLength(1);
  });

  it('marks a row with no endpoints dispatched, and never sweeps it again', async () => {
    const { client } = await arrange(413);
    await createRequestThroughAPI(client);
    await app.webhooks.drain();
    expect(await app.sql('select dispatched_at is not null as dispatched from event_outbox')).toEqual([{ dispatched: true }]);
    expect(await app.sql('select id from webhook_deliveries')).toEqual([]);
    advance(6 * MINUTE);
    expect(await app.webhooks.sweep()).toBe(0);
  });

  it('keeps a row for the next tick when the sweep itself cannot send', async () => {
    const { client } = await arrange(414);
    const receiver = await registerReceiver(app, client, { url: 'https://hooks.caller-fixture.net/retry' });
    app.webhooks.queue.failNext(2);
    await createRequestThroughAPI(client);
    advance(6 * MINUTE);
    await expect(app.webhooks.sweep()).rejects.toThrow();
    advance(MINUTE);
    expect(await app.webhooks.sweep()).toBe(1);
    await app.webhooks.drain();
    expect(receiver.received).toHaveLength(1);
  });
});
