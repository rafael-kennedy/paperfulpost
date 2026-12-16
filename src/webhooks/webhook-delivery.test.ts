// Plan 0002 Tests, Events and webhooks (unit 4): what a receiver gets
// through the real path (API write, outbox, queue consumer, vault signer,
// fetch guard), that it goes to the event's own account and mode only
// (R2-6), that a duplicate queue message sends nothing twice, and the
// retry schedule.
import { describe, expect, it } from 'vitest';
import { seedAccount, seedPriceList, seedWebhookEndpoint, type SeededAccount } from '@/seed/scenarios/scenario-builders';
import { startScenario } from '@/test-utils/scenario';
import { useTestApp } from '@/test-utils/setup-app';
import { createTestClient, type TestClient } from '@/test-utils/test-client';
import { createRequestThroughAPI, expectedSignature, registerReceiver } from '@/test-utils/webhook-fixtures';
import { handleWebhookMessage } from '@/webhooks/handle-webhook-message';
import { MAX_RESPONSE_BYTES } from '@/webhooks/deliver-webhook';

const app = useTestApp();

async function arrange(seed: number): Promise<{ account: SeededAccount; client: TestClient }> {
  const context = startScenario(app, seed);
  await seedPriceList(context);
  const account = await seedAccount(context);
  return { account, client: createTestClient(app, account.testKey.raw) };
}

// Points a seeded endpoint at its own URL and counts what reaches it.
async function listenAt(endpointID: string, url: string): Promise<string[]> {
  await app.sql('update webhook_endpoints set url = $1 where id = $2', [url, endpointID]);
  const bodies: string[] = [];
  app.fetcher.handlers.set(url, async (request) => {
    bodies.push(await request.text());
    return new Response('ok');
  });
  return bodies;
}

describe('webhook bodies', () => {
  it('sends a rich body with metadata, signed by Standard Webhooks with the endpoint secret', async () => {
    const { client } = await arrange(401);
    const receiver = await registerReceiver(app, client, { url: 'https://hooks.caller-fixture.net/rich' });
    const requestID = await createRequestThroughAPI(client, { metadata: { ref: 'synthetic-1' } });
    await app.webhooks.drain();

    expect(receiver.received).toHaveLength(1);
    const [delivery] = receiver.received;
    if (delivery === undefined) throw new TypeError('no delivery');
    const event = (await client.get('/v1/events')).body['data'];
    expect(delivery.json).toEqual((event as unknown[])[0]);
    expect(delivery.json).toMatchObject({
      object: 'event', type: 'signature_request.created', livemode: false, data: { object: { id: requestID, metadata: { ref: 'synthetic-1' } } },
    });
    expect(delivery.headers.get('webhook-id')).toBe(delivery.json['id']);
    expect(delivery.headers.get('webhook-timestamp')).toBe(String(Math.floor(app.clock.now().getTime() / 1000)));
    expect(delivery.headers.get('content-type')).toBe('application/json');
    expect(delivery.headers.get('webhook-signature')).toBe(await expectedSignature(receiver, delivery));
    expect(await app.sql('select status, attempts, last_status_code from webhook_deliveries')).toEqual([{ status: 'succeeded', attempts: 1, last_status_code: 200 }]);
    expect(await app.sql('select dispatched_at is not null as dispatched from event_outbox')).toEqual([{ dispatched: true }]);
  });

  it('sends a doorbell body of type, id, object_id, created and metadata only', async () => {
    const { client } = await arrange(402);
    const receiver = await registerReceiver(app, client, { url: 'https://hooks.caller-fixture.net/bell', payloadStyle: 'doorbell' });
    const requestID = await createRequestThroughAPI(client, { metadata: { ref: 'synthetic-2' } });
    await app.webhooks.drain();
    const [delivery] = receiver.received;
    if (delivery === undefined) throw new TypeError('no delivery');
    expect(Object.keys(delivery.json).sort()).toEqual(['created', 'id', 'metadata', 'object_id', 'type']);
    expect(delivery.json).toMatchObject({ type: 'signature_request.created', object_id: requestID, metadata: { ref: 'synthetic-2' } });
    expect(delivery.headers.get('webhook-signature')).toBe(await expectedSignature(receiver, delivery));
  });

  it('reads at most 256 KB of the answer, and follows no redirect', async () => {
    const { client } = await arrange(403);
    const receiver = await registerReceiver(app, client, { url: 'https://hooks.caller-fixture.net/big' });
    let pulled = 0;
    app.fetcher.handlers.set(receiver.url, () => new Response(new ReadableStream({
      pull: (controller) => {
        pulled += 64 * 1024;
        controller.enqueue(new Uint8Array(64 * 1024));
      },
    }), { status: 200 }));
    await createRequestThroughAPI(client);
    await app.webhooks.drain();
    // An endless answer: the read stops just past the cap and the 200 counts.
    expect(pulled).toBeLessThanOrEqual(MAX_RESPONSE_BYTES + 3 * 64 * 1024);
    expect(await app.sql('select status from webhook_deliveries')).toEqual([{ status: 'succeeded' }]);

    await app.reset();
    const second = await arrange(404);
    const moved = await registerReceiver(app, second.client, { url: 'https://hooks.caller-fixture.net/moved' });
    const elsewhere = await registerReceiver(app, second.client, { url: 'https://hooks.caller-fixture.net/elsewhere' });
    app.fetcher.handlers.set(moved.url, () => new Response(null, { status: 307, headers: { location: elsewhere.url } }));
    await createRequestThroughAPI(second.client);
    // Only the redirecting endpoint is subscribed: the other one is deleted.
    expect((await second.client.delete(`/v1/webhook_endpoints/${elsewhere.endpointID}`)).status).toBe(200);
    await app.webhooks.drain();
    expect(elsewhere.received).toEqual([]);
    expect(await app.sql('select endpoint_id, status, last_status_code from webhook_deliveries order by endpoint_id')).toContainEqual(
      { endpoint_id: moved.endpointID, status: 'pending', last_status_code: 307 },
    );
  });
});

describe('cross-account delivery (R2-6)', () => {
  it("delivers an event to its own account's endpoints of its own mode, and nowhere else", async () => {
    const context = startScenario(app, 405);
    await seedPriceList(context);
    const a = await seedAccount(context);
    const b = await seedAccount(context);
    const clientA = createTestClient(app, a.testKey.raw);
    const clientB = createTestClient(app, b.testKey.raw);
    const aTest = await registerReceiver(app, clientA, { url: 'https://hooks.caller-fixture.net/a-test' });
    const bTest = await registerReceiver(app, clientB, { url: 'https://hooks.caller-fixture.net/b-test' });
    const aLive = await listenAt((await seedWebhookEndpoint(context, { accountID: a.accountID, mode: 'live' })).endpointID, 'https://hooks.caller-fixture.net/a-live');
    const bLive = await listenAt((await seedWebhookEndpoint(context, { accountID: b.accountID, mode: 'live' })).endpointID, 'https://hooks.caller-fixture.net/b-live');

    const requestA = await createRequestThroughAPI(clientA, { metadata: { ref: 'a' } });
    await app.webhooks.drain();
    expect(aTest.received.map((delivery) => delivery.json['data'])).toEqual([expect.objectContaining({ object: expect.objectContaining({ id: requestA }) })]);
    expect([bTest.received, aLive, bLive]).toEqual([[], [], []]);

    const requestB = await createRequestThroughAPI(clientB, { metadata: { ref: 'b' } });
    await app.webhooks.drain();
    expect(aTest.received).toHaveLength(1);
    expect(bTest.received.map((delivery) => (delivery.json['data'] as { object: { id: string } }).object.id)).toEqual([requestB]);
    expect([aLive, bLive]).toEqual([[], []]);
    // Each delivery row names its event's own account.
    expect(await app.sql('select d.account_id = e.account_id and d.mode = e.mode as own from webhook_deliveries d join events e on e.id = d.event_id'))
      .toEqual([{ own: true }, { own: true }]);
  });
});

describe('duplicate queue messages', () => {
  it('records and sends one delivery per endpoint when the outbox message and the attempt message each arrive twice', async () => {
    const { client } = await arrange(406);
    const first = await registerReceiver(app, client, { url: 'https://hooks.caller-fixture.net/one' });
    const second = await registerReceiver(app, client, { url: 'https://hooks.caller-fixture.net/two' });
    await createRequestThroughAPI(client);
    const outboxMessages = app.webhooks.queue.takeDue();
    expect(outboxMessages.map((message) => message.body)).toEqual([{ kind: 'outbox', outboxID: expect.any(String) }]);
    const [outbox] = outboxMessages;
    if (outbox === undefined) throw new TypeError('no outbox message');
    // Queues delivers at least once: the same outbox message, twice.
    await handleWebhookMessage(app.webhooks.deps, outbox.body);
    await handleWebhookMessage(app.webhooks.deps, outbox.body);
    const attempts = app.webhooks.queue.takeDue();
    expect(attempts).toHaveLength(2);
    // And each attempt message twice, after a failed answer, so the
    // second copy finds the delivery still pending.
    first.status = 500;
    second.status = 500;
    for (const attempt of [...attempts, ...attempts]) await handleWebhookMessage(app.webhooks.deps, attempt.body);
    expect([first.received.length, second.received.length]).toEqual([1, 1]);
    expect(await app.sql('select status, attempts from webhook_deliveries')).toEqual([{ status: 'pending', attempts: 1 }, { status: 'pending', attempts: 1 }]);
    // One retry each, not two.
    expect(app.webhooks.queue.pending.map((message) => message.body)).toEqual([
      { kind: 'delivery', deliveryID: expect.any(String), attempt: 2 }, { kind: 'delivery', deliveryID: expect.any(String), attempt: 2 },
    ]);
  });
});

describe('retries', () => {
  it('retries at 1 m, 5 m, 30 m, 2 h, 6 h, then every 12 h, and fails the delivery after 11 attempts', async () => {
    const { client } = await arrange(407);
    const receiver = await registerReceiver(app, client, { url: 'https://hooks.caller-fixture.net/down' });
    receiver.status = 503;
    const start = app.clock.now().getTime();
    await createRequestThroughAPI(client);
    const sentAt: number[] = [];
    app.fetcher.handlers.set(receiver.url, () => {
      sentAt.push(app.clock.now().getTime());
      return new Response('down', { status: 503 });
    });
    for (let step = 0; step < 20 && app.webhooks.queue.pending.length > 0; step += 1) {
      await app.webhooks.drain();
      const next = Math.min(...app.webhooks.queue.pending.map((message) => message.dueAt));
      if (Number.isFinite(next)) app.clock.set(new Date(next));
    }
    const gaps = sentAt.slice(1).map((at, index) => (at - (sentAt[index] ?? 0)) / 1000);
    expect(gaps).toEqual([60, 300, 1800, 7200, 21_600, 43_200, 43_200, 43_200, 43_200, 43_200]);
    expect(sentAt[0]).toBe(start);
    expect((sentAt.at(-1) ?? 0) - start).toBeLessThan(3 * 24 * 60 * 60 * 1000);
    expect(await app.sql('select status, attempts, last_status_code, next_attempt_at from webhook_deliveries')).toEqual([
      { status: 'failed', attempts: 11, last_status_code: 503, next_attempt_at: null },
    ]);
    expect(app.webhooks.queue.pending).toEqual([]);
  });
});

// verify-17 V17-4: a crash retried without end would strand the delivery
// pending with its claim set, and a resend whose send failed would leave
// its deliveries unsent.
describe('crash retries and lost sends', () => {
  it('fails the delivery and releases its claim after 5 crash retries, through the dead-letter consumer', async () => {
    const { client } = await arrange(408);
    const receiver = await registerReceiver(app, client, { url: 'https://hooks.caller-fixture.net/crash' });
    // Every signature call dies, as a crashing consumer would after its claim.
    app.setVaultInterceptor(async (pathname) => {
      if (pathname === '/webhook-signatures') throw new TypeError('synthetic crash');
    });
    await createRequestThroughAPI(client);
    for (let step = 0; step < 10; step += 1) {
      await app.webhooks.drain();
      app.clock.set(new Date(app.clock.now().getTime() + 150_000));
    }
    expect(receiver.received).toEqual([]);
    expect(app.webhooks.deadLetters).toEqual([{ kind: 'delivery', deliveryID: expect.any(String), attempt: 1 }]);
    expect(await app.sql('select status, attempts, claimed_at, next_attempt_at from webhook_deliveries')).toEqual([
      { status: 'failed', attempts: 1, claimed_at: null, next_attempt_at: null },
    ]);
    expect(app.webhooks.queue.pending).toEqual([]);
  });

  it('sends a resend whose queue send failed through the sweeper', async () => {
    const { client } = await arrange(409);
    const receiver = await registerReceiver(app, client, { url: 'https://hooks.caller-fixture.net/resent' });
    await createRequestThroughAPI(client);
    await app.webhooks.drain();
    const eventID = String(receiver.received[0]?.json['id']);
    // Past the sweep window of the create, so only the resend can open it.
    app.clock.set(new Date(app.clock.now().getTime() + 60 * 60_000));
    app.webhooks.queue.failNext(1);
    expect((await client.post(`/v1/events/${eventID}/resend`)).status).toBe(202);
    expect(app.webhooks.queue.pending).toEqual([]);
    app.clock.set(new Date(app.clock.now().getTime() + 6 * 60_000));
    expect(await app.webhooks.sweep()).toBe(1);
    await app.webhooks.drain();
    expect(receiver.received.map((delivery) => delivery.json['id'])).toEqual([eventID, eventID]);
    expect(await app.sql('select status, attempts from webhook_deliveries')).toEqual([{ status: 'succeeded', attempts: 1 }]);
    expect(await app.sql('select dispatched_at is not null as dispatched from event_outbox')).toEqual([{ dispatched: true }]);
  });
});
