// The signature_request routes' alarms: metadata filters stay inside the
// caller's account, delete_data removes the request's data and keeps its
// custody chain, the test-mode daily cap holds, and live keys are refused.
import { describe, expect, it, vi } from 'vitest';
import { seedAccount, seedAPIKey, seedPriceList, seedRequest, type SeededAccount } from '@/seed/scenarios/scenario-builders';
import { startScenario } from '@/test-utils/scenario';
import { useTestApp } from '@/test-utils/setup-app';
import { createTestClient, errorCode, type TestClient } from '@/test-utils/test-client';
import { makePDF, makePlainPDF, pdfBlob } from '@/test-utils/make-documents';

const app = useTestApp();

async function arrange(seed: number): Promise<{ account: SeededAccount; other: SeededAccount; client: TestClient; pdf: Uint8Array }> {
  const context = startScenario(app, seed);
  await seedPriceList(context);
  const account = await seedAccount(context);
  const other = await seedAccount(context);
  return { account, other, client: createTestClient(app, account.testKey.raw), pdf: makePlainPDF(2) };
}

function pdfForm(pdf: Uint8Array, fields: Readonly<Record<string, string>>): FormData {
  const form = new FormData();
  form.set('file', pdfBlob(pdf));
  for (const [key, value] of Object.entries(fields)) form.set(key, value);
  return form;
}

async function create(client: TestClient, pdf: Uint8Array, metadata: Readonly<Record<string, string>>, fields: Readonly<Record<string, string>> = {}) {
  const form = pdfForm(pdf, { 'signer[name]': 'Test Signer', ...fields });
  for (const [key, value] of Object.entries(metadata)) form.set(`metadata[${key}]`, value);
  const response = await client.post('/v1/signature_requests', { form });
  expect(response.status, JSON.stringify(response.body)).toBe(201);
  return String(response.body['id']);
}

function ids(response: { body: Record<string, unknown> }): string[] {
  const rows = response.body['data'];
  return Array.isArray(rows) ? rows.map((row: { id: string }) => row.id).sort() : [];
}

describe('metadata filters', () => {
  it('return only matching requests of the caller\'s account, ANDed across keys', async () => {
    const { client, pdf, other } = await arrange(61);
    const both = await create(client, pdf, { team: 'blue', region: 'east' });
    const blueOnly = await create(client, pdf, { team: 'blue', region: 'west' });
    await create(client, pdf, { team: 'red', region: 'east' });
    // The other account has a request with the same metadata.
    await create(createTestClient(app, other.testKey.raw), pdf, { team: 'blue', region: 'east' });
    expect(ids(await client.get('/v1/signature_requests?metadata[team]=blue'))).toEqual([both, blueOnly].sort());
    expect(ids(await client.get('/v1/signature_requests?metadata[team]=blue&metadata[region]=east'))).toEqual([both]);
    expect(ids(await client.get('/v1/signature_requests?metadata[team]=green'))).toEqual([]);
  });
});

describe('delete_data', () => {
  it('refuses an open request with 409 and changes nothing', async () => {
    const { client, pdf } = await arrange(62);
    const id = await create(client, pdf, { ref: 'keep' });
    const before = await app.sql('select r.*, (select count(*) from metadata_index) as indexed, (select count(*) from files where deleted_at is null) as files from requests r');
    const response = await client.post(`/v1/signature_requests/${id}/delete_data`);
    expect([response.status, errorCode(response)]).toEqual([409, 'request_open']);
    expect(await app.sql('select r.*, (select count(*) from metadata_index) as indexed, (select count(*) from files where deleted_at is null) as files from requests r')).toEqual(before);
    // The original, its skeleton and the stamped tail.
    expect(app.blobs.objects.size).toBe(3);
  });

  it('removes documents, signer fields, field labels and anchors, metadata and index rows, keeps custody and writes the audit row', async () => {
    const { client } = await arrange(63);
    // A tag label and an anchor with a label: caller text that may name a person.
    const pdf = makePDF([{ texts: [{ text: '{{sign:Synthetic Witness}}', x: 72, y: 300 }, { text: 'Signature:', x: 72, y: 100 }] }]);
    const id = await create(client, pdf, { ref: 'erase-me' }, { 'signature_fields[0][anchor]': 'Signature:', 'signature_fields[0][label]': 'Synthetic Lessee' });
    const fieldText = 'select label, anchor_text from signature_fields where request_id = $1 order by position';
    expect(await app.sql(fieldText, [id])).toEqual([{ label: 'Synthetic Witness', anchor_text: null }, { label: 'Synthetic Lessee', anchor_text: 'Signature:' }]);
    expect((await client.post(`/v1/signature_requests/${id}/cancel`)).status).toBe(200);
    const custodyBefore = await app.sql<{ type: string }>('select type from custody_events where request_id = $1 order by seq', [id]);

    const response = await client.post(`/v1/signature_requests/${id}/delete_data`);
    expect(response.status, JSON.stringify(response.body)).toBe(200);
    expect(response.body['data_deleted']).toBe(true);
    expect(app.blobs.objects.size).toBe(0);
    expect(await app.sql(`select signer_name_sealed, signer_address_sealed, metadata_sealed, name_hmac, address_hmac, stamped_object_key
      from requests where id = $1`, [id])).toEqual([{
      signer_name_sealed: null, signer_address_sealed: null, metadata_sealed: null, name_hmac: null, address_hmac: null, stamped_object_key: null,
    }]);
    expect(await app.sql('select object_key from files where deleted_at is null or object_key is not null or skeleton_object_key is not null')).toEqual([]);
    expect(await app.sql('select * from metadata_index where request_id = $1', [id])).toEqual([]);
    // The created and canceled events stay; their copies of the request go.
    expect(await app.sql('select type, snapshot_sealed from events order by created_at')).toEqual([
      { type: 'signature_request.created', snapshot_sealed: null }, { type: 'signature_request.canceled', snapshot_sealed: null },
    ]);
    expect(await app.sql<{ type: string }>('select type from custody_events where request_id = $1 order by seq', [id]))
      .toEqual([...custodyBefore, { type: 'request.data_deleted' }]);
    expect(await app.sql(`select action from audit_events where subject_id = $1 and action = 'AUDIT_REQUEST_DATA_DELETED'`, [id])).toHaveLength(1);
    expect(ids(await client.get('/v1/signature_requests?metadata[ref]=erase-me'))).toEqual([]);
    const read = await client.get(`/v1/signature_requests/${id}`);
    expect(read.body['metadata']).toEqual({});
    expect(await app.sql(fieldText, [id])).toEqual([{ label: null, anchor_text: null }, { label: null, anchor_text: null }]);
    for (const body of [response.body, read.body]) {
      expect(body['signature_fields']).toMatchObject([{ source: 'tag', label: null }, { source: 'anchor', label: null }]);
    }
  });
});

describe('delete_data when an object remove fails', () => {
  it('shreds the file key at once, and a retry removes what is left before answering 200', async () => {
    const { client, pdf } = await arrange(67);
    const id = await create(client, pdf, { ref: 'retry-me' });
    expect((await client.post(`/v1/signature_requests/${id}/cancel`)).status).toBe(200);
    const remove = vi.spyOn(app.blobs, 'remove').mockRejectedValueOnce(new TypeError('object store unavailable'));

    const failed = await client.post(`/v1/signature_requests/${id}/delete_data`);
    expect([failed.status, errorCode(failed)]).toEqual([500, 'internal_error']);
    // The object is still stored, but its key is gone, so it cannot be
    // opened; the skeleton and the stamped tail, removed after it, are
    // still there too.
    expect(app.blobs.objects.size).toBe(3);
    expect(await app.sql<{ pending: boolean; skeleton: boolean; key: string | null }>(
      'select object_key is not null as pending, skeleton_object_key is not null as skeleton, data_key_wrapped as key from files',
    )).toEqual([{ pending: true, skeleton: true, key: null }]);

    const retried = await client.post(`/v1/signature_requests/${id}/delete_data`);
    expect([retried.status, retried.body['data_deleted']]).toEqual([200, true]);
    expect(app.blobs.objects.size).toBe(0);
    expect(await app.sql('select object_key from files where object_key is not null or skeleton_object_key is not null')).toEqual([]);
    expect(remove).toHaveBeenCalledTimes(4);
    remove.mockRestore();
  });
});

describe('test mode limits', () => {
  it('refuses the 51st test create in a UTC day, and allows it the next day', async () => {
    const { account, client, pdf } = await arrange(64);
    const context = startScenario(app, 65);
    for (let index = 0; index < 49; index += 1) await seedRequest(context, account, { status: 'awaiting_signer' });
    await create(client, pdf, {});
    const refused = await client.post('/v1/signature_requests', { json: { signer: { name: 'Test Signer' }, file: 'file_unused' } });
    expect([refused.status, errorCode(refused)]).toEqual([429, 'test_mode_daily_limit']);
    app.clock.set(new Date('2026-01-06T00:00:01Z'));
    await create(client, pdf, {});
  });

  it('refuses a live key before any work', async () => {
    const context = startScenario(app, 66);
    const account = await seedAccount(context);
    const live = await seedAPIKey(context, account, 'live');
    const response = await createTestClient(app, live.raw).get('/v1/signature_requests');
    expect([response.status, errorCode(response)]).toEqual([401, 'live_mode_unavailable']);
    expect(await app.sql('select id from request_logs')).toEqual([]);
  });
});

describe('create, when a step after stamping fails', () => {
  it('keeps the committed request and its objects when the mail send fails after commit', async () => {
    const { client, pdf } = await arrange(68);
    const store = app.blobs.put;
    const put = vi.spyOn(app.blobs, 'put').mockImplementation(async (key, bytes, contentType) => {
      if (key.endsWith('/letter')) throw new TypeError('object store unavailable');
      return store(key, bytes, contentType);
    });
    const response = await client.post('/v1/signature_requests', { form: pdfForm(pdf, {
      'signer[name]': 'Test Signer', delivery: 'mail', 'signer[address][line1]': '1 Synthetic Way', 'signer[address][city]': 'Testville',
      'signer[address][state]': 'KY', 'signer[address][postal_code]': '40403',
    }) });
    put.mockRestore();
    expect([response.status, response.body['status_detail']]).toEqual([201, 'printing']);
    expect(await app.sql('select status_detail, letter_object_key from requests')).toEqual([{ status_detail: 'printing', letter_object_key: null }]);
    // The original, its skeleton and the stamped tail.
    expect(app.blobs.objects.size).toBe(3);
  });

  it('removes the stamped PDF it stored when its transaction fails, and keeps the attached file', async () => {
    const { client, pdf } = await arrange(69);
    const uploaded = await client.post('/v1/files', { form: pdfForm(pdf, {}) });
    const fileID = String(uploaded.body['id']);
    const fileObjects = [...app.blobs.objects.keys()];
    const put = vi.spyOn(app.blobs, 'put');
    let competed = false;
    // During the first create's stamp, a second create takes the file and
    // commits, so the first fails with file_already_used in its transaction.
    app.setPDFInterceptor(async (pathname, forward) => {
      if (!competed && pathname.endsWith('/stamp')) {
        competed = true;
        const competing = await client.post('/v1/signature_requests', { json: { file: fileID, signer: { name: 'Test Signer' } } });
        expect(competing.status).toBe(201);
      }
      return forward();
    });
    const before = app.blobs.objects.size;
    const refused = await client.post('/v1/signature_requests', { json: { file: fileID, signer: { name: 'Test Signer' } } });
    app.setPDFInterceptor(null);
    const stampedKeys = put.mock.calls.map(([key]) => key).filter((key) => key.endsWith('/stamped'));
    put.mockRestore();
    expect([refused.status, errorCode(refused)]).toEqual([409, 'file_already_used']);
    // Both creates stored a stamped PDF; only the competing one's remains.
    expect(stampedKeys).toHaveLength(2);
    const committed = await app.sql<{ key: string }>('select stamped_object_key as key from requests');
    expect(committed).toHaveLength(1);
    expect(app.blobs.objects.size).toBe(before + 1);
    expect([...app.blobs.objects.keys()].sort()).toEqual([...fileObjects, committed[0]?.key].sort());
  });
});
