// Plan 0002 Tests (unit 4, R1-19, R4-5): the advance test helper walks a
// request through the shared transition, so it writes the custody entries,
// events and outbox rows the real path will, fills result with a synthetic
// scan file_, and refuses live keys and live requests with 404.
import { describe, expect, it } from 'vitest';
import { seedAccount, seedAPIKey, seedPriceList, seedRequest, type SeededAccount } from '@/seed/scenarios/scenario-builders';
import { startScenario } from '@/test-utils/scenario';
import { useTestApp } from '@/test-utils/setup-app';
import { createTestClient, errorCode, type TestClient } from '@/test-utils/test-client';
import { createRequestThroughAPI, registerReceiver } from '@/test-utils/webhook-fixtures';

const app = useTestApp();

async function arrange(seed: number): Promise<{ account: SeededAccount; client: TestClient }> {
  const context = startScenario(app, seed);
  await seedPriceList(context);
  const account = await seedAccount(context);
  return { account, client: createTestClient(app, account.testKey.raw) };
}

const advancePath = (id: string): string => `/v1/test_helpers/signature_requests/${id}/advance`;

function mailedFields(postalCode: string): Record<string, string> {
  return {
    delivery: 'mail', 'signer[address][line1]': '1 Synthetic Way', 'signer[address][city]': 'Testville', 'signer[address][state]': 'KY',
    'signer[address][postal_code]': postalCode,
  };
}

async function eventTypes(client: TestClient): Promise<string[]> {
  const listed = await client.get('/v1/events?limit=100');
  return (listed.body['data'] as { type: string }[]).map((event) => event.type);
}

describe('advance', () => {
  it('walks a link request to completed through received, with events, custody, webhooks and a scan file_', async () => {
    const { client } = await arrange(421);
    const receiver = await registerReceiver(app, client, { url: 'https://hooks.caller-fixture.net/advance', payloadStyle: 'doorbell' });
    const id = await createRequestThroughAPI(client, { metadata: { ref: 'walk' } });
    const response = await client.post(advancePath(id), { json: { status: 'completed' } });
    expect(response.status, JSON.stringify(response.body)).toBe(200);
    expect(response.body).toMatchObject({ status: 'completed', status_detail: null, result: { outcome: 'signed', scan: expect.stringMatching(/^file_/u) } });
    expect(await eventTypes(client)).toEqual(['signature_request.created', 'signature_request.updated', 'signature_request.completed']);
    const custody = await app.sql<{ type: string; status: string; source: string }>(
      `select type, body->>'status' as status, body->>'source' as source from custody_events where request_id = $1 and type = 'status.changed' order by seq`, [id]);
    expect(custody).toEqual([{ type: 'status.changed', status: 'processing', source: 'test_helper' }, { type: 'status.changed', status: 'completed', source: 'test_helper' }]);
    await app.webhooks.drain();
    expect(receiver.received.map((delivery) => [delivery.json['type'], delivery.json['metadata']])).toEqual([
      ['signature_request.created', { ref: 'walk' }], ['signature_request.updated', { ref: 'walk' }], ['signature_request.completed', { ref: 'walk' }],
    ]);
    // The scan is a stored file of the account, served like any result.
    const scanID = (response.body['result'] as { scan: string }).scan;
    expect(await app.sql('select purpose from files where id = $1', [scanID])).toEqual([{ purpose: 'scan' }]);
    // Nothing is ahead of a completed request.
    const again = await client.post(advancePath(id), { json: { status: 'processing' } });
    expect([again.status, errorCode(again)]).toEqual([409, 'transition_invalid']);
  });

  it('takes a mailed request through in_mail and delivered, and stops the magic 00001 address as undeliverable', async () => {
    const { client } = await arrange(422);
    const mailed = await createRequestThroughAPI(client, { fields: mailedFields('40403') });
    expect((await client.post(advancePath(mailed), { json: { status: 'processing' } })).body).toMatchObject({ status: 'processing', status_detail: 'received' });
    const details = await app.sql<{ detail: string }>(
      `select body->>'status_detail' as detail from custody_events where request_id = $1 and type = 'status.changed' order by seq`, [mailed]);
    expect(details.map((row) => row.detail)).toEqual(['in_mail', 'delivered', 'received']);

    const objectsBefore = app.blobs.objects.size;
    const magic = await createRequestThroughAPI(client, { fields: mailedFields('00001') });
    const stopped = await client.post(advancePath(magic), { json: { status: 'completed' } });
    expect(stopped.body).toMatchObject({ status: 'requires_action', status_detail: 'undeliverable', result: null });
    // The unused scan is not left behind: only the request's original,
    // skeleton, stamped tail and the fake mail's letter (unit 5p) are new.
    expect(app.blobs.objects.size).toBe(objectsBefore + 4);
  });

  it('cancels a mailed request at the magic 00001 address instead of stopping it as undeliverable', async () => {
    const { client } = await arrange(423);
    const magic = await createRequestThroughAPI(client, { fields: mailedFields('00001') });
    const canceled = await client.post(advancePath(magic), { json: { status: 'canceled', status_detail: 'by_caller' } });
    expect(canceled.body).toMatchObject({ status: 'canceled' });
  });

  // Plan 0004 (superseding plan 0001's expiry rule): expiry with nothing
  // returned refunds every line not done, as a caller cancel does, and both
  // keep only the creation fee.
  it('refunds pages, unbranded and attestation on expiry as on a caller cancel, keeping only the creation fee', async () => {
    const { client } = await arrange(424);
    const expiring = await createRequestThroughAPI(client, { fields: { branding: 'unbranded' } });
    const canceling = await createRequestThroughAPI(client, { fields: { branding: 'unbranded' } });
    // Attestation is not priced before plan C: a synthetic line stands in.
    for (const id of [expiring, canceling]) {
      await app.sql(`insert into request_charges (request_id, account_id, mode, line, quantity, unit_cents, cents, state, settles_on, created_at)
        select request_id, account_id, mode, 'attestation', 1, 300, 300, 'refundable', 'attestation_done', created_at from request_charges where request_id = $1 and line = 'pages'`, [id]);
    }
    const expired = await client.post(advancePath(expiring), { json: { status: 'expired' } });
    expect(expired.body).toMatchObject({ status: 'expired' });
    expect((await client.post(`/v1/signature_requests/${canceling}/cancel`)).status).toBe(200);
    const states = async (id: string) => app.sql('select line, state from request_charges where request_id = $1 order by line', [id]);
    for (const id of [expiring, canceling]) {
      expect(await states(id)).toEqual([
        { line: 'attestation', state: 'refunded' }, { line: 'creation_fee', state: 'settled' }, { line: 'pages', state: 'refunded' }, { line: 'unbranded', state: 'refunded' },
      ]);
    }
  });

  it('refuses a live key, and a live request, with 404', async () => {
    const context = startScenario(app, 423);
    await seedPriceList(context);
    const account = await seedAccount(context);
    const liveKey = await seedAPIKey(context, account, 'live');
    const testRequest = await seedRequest(context, account, { status: 'awaiting_signer' });
    const liveRequest = await seedRequest(context, account, { status: 'awaiting_signer', mode: 'live' });
    const live = await createTestClient(app, liveKey.raw).post(advancePath(testRequest.requestID), { json: { status: 'processing' } });
    expect(live.status).toBe(404);
    const test = await createTestClient(app, account.testKey.raw).post(advancePath(liveRequest.requestID), { json: { status: 'processing' } });
    expect(test.status).toBe(404);
    expect(await app.sql('select status from requests where id = $1', [liveRequest.requestID])).toEqual([{ status: 'awaiting_signer' }]);
    expect(await app.sql('select id from events')).toEqual([]);
  });
});
