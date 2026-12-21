// Plan 0003 alarms. Signer coordinates are checked, then discarded: no
// stored row, event, webhook or saved response holds them, and errors
// never echo them. City and state are kept in plain columns on live
// requests only, never from coordinates, and erased by delete_data.
// Coordinates are in open ocean and the city is invented, so a hit on
// either string can only be this test's input.
import { describe, expect, it } from 'vitest';
import { readSignerPlace } from '@/requests/seal-signer-and-metadata';
import { toRequestSealing } from '@/requests/serialize-signature-request';
import { seedAccount, seedAPIKey, seedPriceList, seedRequest } from '@/seed/scenarios/scenario-builders';
import { startScenario } from '@/test-utils/scenario';
import { useTestApp } from '@/test-utils/setup-app';
import { createTestClient, errorCode, type APIResponse, type TestClient } from '@/test-utils/test-client';
import { makePlainPDF, pdfBlob } from '@/test-utils/make-documents';
import { registerReceiver } from '@/test-utils/webhook-fixtures';

const app = useTestApp();

const OCEAN = { latitude: -48.8767, longitude: -123.3933 };
const OCEAN_TEXTS = ['48.8767', '123.3933'];
const CITY = 'Quillmere Hollow';
const ADDRESS = { line1: '12 Placeholder Road', city: CITY, state: 'KY', postal_code: '00042' };

async function arrange(seed: number): Promise<{ client: TestClient; uploadFile: () => Promise<string> }> {
  const context = startScenario(app, seed);
  await seedPriceList(context);
  const account = await seedAccount(context);
  const client = createTestClient(app, account.testKey.raw);
  const uploadFile = async () => {
    const form = new FormData();
    form.set('file', pdfBlob(makePlainPDF(2)));
    const uploaded = await client.post('/v1/files', { form });
    expect(uploaded.status, JSON.stringify(uploaded.body)).toBe(201);
    return String(uploaded.body['id']);
  };
  return { client, uploadFile };
}

function expectNoneOf(texts: readonly string[], value: unknown): void {
  const text = JSON.stringify(value);
  for (const needle of texts) expect(text).not.toContain(needle);
}

// The sealed signer columns, opened with the test vault (V1-3): a
// regression that sealed the whole signer object would show here only.
async function openSignerColumns(requestID: string): Promise<Record<string, string>> {
  const [row] = await app.sql<{ account_id: string; data_key_wrapped: string; key_version: number; name: string; address: string | null }>(
    `select account_id, data_key_wrapped, key_version, signer_name_sealed as name, signer_address_sealed as address from requests where id = $1 and mode = 'test'`, [requestID]);
  if (row?.address == null) throw new TypeError('the request has a sealed address');
  const sealing = toRequestSealing({ id: requestID, accountID: row.account_id, mode: 'test', dataKeyWrapped: row.data_key_wrapped, keyVersion: row.key_version });
  return app.vault.openFields(sealing, { signer_name: row.name, signer_address: row.address });
}

function expectParamError(response: APIResponse, code: string, param: string): void {
  const error = response.body['error'] as Record<string, unknown> | undefined;
  expect([response.status, errorCode(response), error?.['param']]).toEqual([400, code, param]);
}

describe('signer coordinates', () => {
  it('are accepted on a JSON create and kept nowhere: row, sealed signer, event, webhook or saved response', async () => {
    const { client, uploadFile } = await arrange(301);
    const receiver = await registerReceiver(app, client, { url: 'https://hooks.caller-fixture.net/ocean' });
    const body = { file: await uploadFile(), delivery: 'link', signer: { name: 'Test Signer', address: ADDRESS, coordinates: OCEAN } };
    const created = await client.post('/v1/signature_requests', { json: body, idempotencyKey: 'ocean-1' });
    expect(created.status, JSON.stringify(created.body)).toBe(201);
    await app.webhooks.drain();

    const replayed = await client.post('/v1/signature_requests', { json: body, idempotencyKey: 'ocean-1' });
    expect(replayed.headers.get('idempotent-replayed')).toBe('true');
    const signer = await openSignerColumns(String(created.body['id']));
    expect([signer['signer_name'], signer['signer_address']?.includes(CITY)]).toEqual(['Test Signer', true]);
    expectNoneOf(OCEAN_TEXTS, [
      signer,
      created.body, replayed.body, (await client.get('/v1/events')).body, receiver.received.map((delivery) => delivery.text),
      await app.sql('select * from requests'), await app.sql('select * from request_logs'), await app.sql('select * from custody_events'),
    ]);
    expect(receiver.received).toHaveLength(1);
  });

  it('are accepted on a multipart create as strings, exponent notation included', async () => {
    const { client } = await arrange(302);
    for (const latitude of ['5e-05', '-48.8767']) {
      const form = new FormData();
      form.set('file', pdfBlob(makePlainPDF(1)));
      form.set('signer[name]', 'Test Signer');
      form.set('signer[coordinates][latitude]', latitude);
      form.set('signer[coordinates][longitude]', '-123.3933');
      const created = await client.post('/v1/signature_requests', { form });
      expect(created.status, JSON.stringify(created.body)).toBe(201);
    }
  });

  it('refuse a latitude without a longitude, naming the missing property', async () => {
    const { client, uploadFile } = await arrange(303);
    const response = await client.post('/v1/signature_requests', { json: { file: await uploadFile(), signer: { name: 'Test Signer', coordinates: { latitude: OCEAN.latitude } } } });
    expectParamError(response, 'parameter_invalid', 'signer.coordinates.longitude');
  });

  it('refuse values out of range, naming the property and never echoing the value', async () => {
    const { client, uploadFile } = await arrange(304);
    const file = await uploadFile();
    const latitude = await client.post('/v1/signature_requests', { json: { file, signer: { name: 'Test Signer', coordinates: { latitude: 90.01, longitude: OCEAN.longitude } } } });
    expectParamError(latitude, 'parameter_invalid', 'signer.coordinates.latitude');
    expectNoneOf(['90.01'], latitude.body);
    const longitude = await client.post('/v1/signature_requests', { json: { file, signer: { name: 'Test Signer', coordinates: { latitude: OCEAN.latitude, longitude: -180.5 } } } });
    expectParamError(longitude, 'parameter_invalid', 'signer.coordinates.longitude');
    expectNoneOf(['180.5'], longitude.body);
  });

  it('do not stand in for an address on mailed delivery', async () => {
    const { client, uploadFile } = await arrange(305);
    const response = await client.post('/v1/signature_requests', { json: { file: await uploadFile(), delivery: 'mail', signer: { name: 'Test Signer', coordinates: OCEAN } } });
    expectParamError(response, 'parameter_missing', 'signer.address');
    expect(await app.sql('select id from requests')).toEqual([]);
  });

  it('are accepted on a quote, which prices the same as without them', async () => {
    const { client } = await arrange(306);
    const without = await client.post('/v1/quotes', { json: { page_count: 2, signer: { name: 'Test Signer' } } });
    const withCoordinates = await client.post('/v1/quotes', { json: { page_count: 2, signer: { name: 'Test Signer', coordinates: OCEAN } } });
    expect([without.status, withCoordinates.status]).toEqual([200, 200]);
    expect(withCoordinates.body['price']).toEqual(without.body['price']);
  });
});

describe('signer city and state', () => {
  // Live keys are refused at authentication until plan C, so no live
  // create can run here; the mapping the create writes is checked alone.
  it('come from the address on live requests only, never from coordinates', () => {
    const signer = { name: 'Test Signer', address: { ...ADDRESS, city: `  ${CITY} ` }, coordinates: OCEAN };
    expect(readSignerPlace(signer, 'live')).toEqual({ signerCity: CITY, signerState: 'KY' });
    expect(readSignerPlace({ name: 'Test Signer', coordinates: OCEAN }, 'live')).toEqual({ signerCity: null, signerState: null });
    expect(readSignerPlace(signer, 'test')).toEqual({ signerCity: null, signerState: null });
  });

  it('are not stored for a test-mode create', async () => {
    const { client, uploadFile } = await arrange(307);
    const created = await client.post('/v1/signature_requests', { json: { file: await uploadFile(), signer: { name: 'Test Signer', address: ADDRESS, coordinates: OCEAN } } });
    expect(created.status, JSON.stringify(created.body)).toBe(201);
    expect(await app.sql('select signer_city, signer_state from requests')).toEqual([{ signer_city: null, signer_state: null }]);
  });

  // V1-1: the columns are set directly, since live creates cannot run
  // yet, so the alarm rings if a serializer ever selects them.
  it('never reach a response, list, event or webhook when stored', async () => {
    const { client, uploadFile } = await arrange(309);
    const receiver = await registerReceiver(app, client, { url: 'https://hooks.caller-fixture.net/city' });
    const created = await client.post('/v1/signature_requests', { json: { file: await uploadFile(), signer: { name: 'Test Signer', coordinates: OCEAN } } });
    expect(created.status, JSON.stringify(created.body)).toBe(201);
    const id = String(created.body['id']);
    await app.sql(`update requests set signer_city = $2, signer_state = 'KY' where id = $1`, [id, CITY]);

    const canceled = await client.post(`/v1/signature_requests/${id}/cancel`);
    expect(canceled.status, JSON.stringify(canceled.body)).toBe(200);
    await app.webhooks.drain();
    expect(receiver.received.length).toBeGreaterThanOrEqual(2);
    expectNoneOf([CITY], [
      canceled.body, (await client.get(`/v1/signature_requests/${id}`)).body, (await client.get('/v1/signature_requests')).body,
      (await client.get('/v1/events')).body, receiver.received.map((delivery) => delivery.text),
    ]);
  });

  it('are erased by delete_data, and the database refuses a deleted row that keeps either', async () => {
    const context = startScenario(app, 308);
    const account = await seedAccount(context);
    const liveKey = await seedAPIKey(context, account, 'live');
    await app.sql('update platform_settings set live_mode_enabled = true where id = 1');
    const request = await seedRequest(context, account, { status: 'canceled', mode: 'live' });
    const place = 'select signer_city is not null as city, signer_state is not null as state from requests where id = $1';
    expect(await app.sql(place, [request.requestID])).toEqual([{ city: true, state: true }]);

    const deleted = await app.callAs({ role: 'pfp_app', apiKeyHMAC: liveKey.hmac, commit: true, text: 'select * from request_delete_data($1)', params: [request.requestID] });
    expect(deleted.code).toBeNull();
    expect(await app.sql(place, [request.requestID])).toEqual([{ city: false, state: false }]);
    await expect(app.sql(`update requests set signer_city = $2 where id = $1`, [request.requestID, CITY])).rejects.toThrow(/requests_deleted_data/u);
    await expect(app.sql(`update requests set signer_state = 'KY' where id = $1`, [request.requestID])).rejects.toThrow(/requests_deleted_data/u);
  });
});
