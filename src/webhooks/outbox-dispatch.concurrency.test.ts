// Plan 0002 Tests, Events and webhooks (unit 4, R1-17): Queues delivers
// at least once, so the same outbox message, and then the same attempt
// message, may run on two consumers at the same instant. On real Postgres
// with parallel connections as the queue's login, each endpoint still gets
// one delivery row and one request.
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { systemClock } from '@/clock/clock-contract';
import { createMemoryMarkerStore } from '@/events/events-contract';
import { eventOutboxTable, eventsTable } from '@/events/events-schema';
import { generateEvent, generateOutboxRow } from '@/events/generate-event';
import type { QueuedMessage } from '@/queues/queues-contract';
import { insertGeneratedRow } from '@/seed/insert-generated-row';
import { seedAccount, seedRequest, seedWebhookEndpoint } from '@/seed/scenarios/scenario-builders';
import { openRaceDatabase, type RaceDatabase } from '@/test-utils/concurrency-database';
import { importTestVaultKeys } from '@/test-utils/setup-app';
import { createVaultApp } from '@/vault/create-vault-app';
import { createVaultClient } from '@/vault/vault-contract';
import { handleWebhookMessage } from '@/webhooks/handle-webhook-message';
import type { WebhookMessage } from '@/webhooks/webhooks-contract';

let race: RaceDatabase;

beforeAll(async () => {
  race = await openRaceDatabase();
});

afterAll(async () => {
  await race.close();
});

describe('duplicate outbox and attempt messages, concurrently', () => {
  it('records one delivery per endpoint and sends each once', async () => {
    const context = race.context;
    const account = await seedAccount(context);
    const endpoints = [
      await seedWebhookEndpoint(context, { accountID: account.accountID, mode: 'test' }),
      await seedWebhookEndpoint(context, { accountID: account.accountID, mode: 'test' }),
    ];
    for (const [index, endpoint] of endpoints.entries()) {
      await race.owner('update webhook_endpoints set url = $1 where id = $2', [`https://hooks.caller-fixture.net/race-${String(index)}`, endpoint.endpointID]);
    }
    const request = await seedRequest(context, account, { status: 'awaiting_signer' });
    const event = generateEvent({ accountID: account.accountID, mode: 'test', requestID: request.requestID, type: 'signature_request.updated' }, context.rng);
    await insertGeneratedRow(context.sql, eventsTable, { ...event, snapshotSealed: null });
    const outbox = generateOutboxRow({ accountID: account.accountID, mode: 'test', eventID: event.id, createdAt: new Date(), enqueuedAt: new Date(), dispatchedAt: null }, context.rng);
    await insertGeneratedRow(context.sql, eventOutboxTable, outbox);

    const sent: QueuedMessage<WebhookMessage>[] = [];
    const hits = new Map<string, number>();
    const vaultApp = createVaultApp({ resolveKeys: async () => importTestVaultKeys({ document: 1, account: 2, webhook: 3 }) });
    const deps = {
      openDatabase: () => race.openDatabase('pfp_queue_webhooks_login'),
      vault: createVaultClient(async (vaultRequest) => vaultApp.fetch(vaultRequest)),
      queue: { sendBatch: async (messages: readonly QueuedMessage<WebhookMessage>[]) => { sent.push(...messages); } },
      outboxMarker: createMemoryMarkerStore(),
      clock: systemClock,
      fetcher: async (outbound: Request) => {
        hits.set(outbound.url, (hits.get(outbound.url) ?? 0) + 1);
        return new Response('ok');
      },
      ownHosts: ['app.paperfulpost.test'],
      relay: null,
    };

    const outboxMessage = { kind: 'outbox', outboxID: outbox.id };
    await Promise.all([handleWebhookMessage(deps, outboxMessage), handleWebhookMessage(deps, outboxMessage), handleWebhookMessage(deps, outboxMessage)]);
    expect(await race.owner('select count(*)::int as n from webhook_deliveries where outbox_id = $1', [outbox.id])).toEqual([{ n: 2 }]);
    const attempts = sent.splice(0).map((message) => message.body);
    expect(attempts).toHaveLength(2);

    await Promise.all([...attempts, ...attempts, ...attempts].map(async (body) => handleWebhookMessage(deps, body)));
    expect([...hits.values()]).toEqual([1, 1]);
    expect(await race.owner('select status, attempts from webhook_deliveries where outbox_id = $1', [outbox.id]))
      .toEqual([{ status: 'succeeded', attempts: 1 }, { status: 'succeeded', attempts: 1 }]);
    expect(sent).toEqual([]);
  });
});
