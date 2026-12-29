// signer.name is needed only to address a letter. Breaks when a request the
// signer prints needs a name again, when a letter could go out without one,
// or when a refused create leaves a row or a charge.
import { describe, expect, it } from 'vitest';
import { seedAccount, seedPriceList } from '@/seed/scenarios/scenario-builders';
import { makePlainPDF, pdfBlob } from '@/test-utils/make-documents';
import { startScenario } from '@/test-utils/scenario';
import { useTestApp } from '@/test-utils/setup-app';
import { createTestClient, type TestClient } from '@/test-utils/test-client';

const app = useTestApp();

const ADDRESS = { line1: '12 Placeholder Road', city: 'Quillmere Hollow', state: 'KY', postal_code: '00042' };
const SIGNER_COLUMNS = `select signer_name_sealed is null as no_name, name_hmac is null as no_name_hmac,
  signer_address_sealed is null as no_address, address_hmac from requests where id = $1`;

async function uploadFile(client: TestClient): Promise<string> {
  const form = new FormData();
  form.set('file', pdfBlob(makePlainPDF(2)));
  return String((await client.post('/v1/files', { form })).body['id']);
}

async function arrange(seed: number): Promise<{ client: TestClient; file: string }> {
  const context = startScenario(app, seed);
  await seedPriceList(context);
  const client = createTestClient(app, (await seedAccount(context)).testKey.raw);
  return { client, file: await uploadFile(client) };
}

describe('a request without a signer name', () => {
  it('is created from a file alone, stores no name and completes', async () => {
    const { client } = await arrange(9101);
    const form = new FormData();
    form.set('file', pdfBlob(makePlainPDF(2)));
    const created = await client.post('/v1/signature_requests', { form });
    expect(created.status, JSON.stringify(created.body)).toBe(201);
    expect(created.body['signer']).toMatchObject({ name_hmac: null, address_hmac: null });
    const id = String(created.body['id']);
    expect(await app.sql(SIGNER_COLUMNS, [id])).toEqual([{ no_name: true, no_name_hmac: true, no_address: true, address_hmac: null }]);
    const advanced = await client.post(`/v1/test_helpers/signature_requests/${id}/advance`, { json: { status: 'completed', outcome: 'signed' } });
    expect([advanced.status, advanced.body['status']]).toEqual([200, 'completed']);
  });

  it('keeps an address sent alone as the address, never as the name', async () => {
    const { client, file } = await arrange(9102);
    const alone = await client.post('/v1/signature_requests', { json: { file, signer: { address: ADDRESS } } });
    const both = await client.post('/v1/signature_requests', { json: { file: await uploadFile(client), signer: { name: 'Test Signer', address: ADDRESS } } });
    expect([alone.status, both.status]).toEqual([201, 201]);
    const [aloneRow] = await app.sql<{ address_hmac: string }>(SIGNER_COLUMNS, [String(alone.body['id'])]);
    const [bothRow] = await app.sql<{ address_hmac: string }>(SIGNER_COLUMNS, [String(both.body['id'])]);
    expect(aloneRow).toMatchObject({ no_name: true, no_name_hmac: true, no_address: false });
    expect(aloneRow?.address_hmac).toBe(bothRow?.address_hmac);
  });

  it.each(['mail', 'mail_with_return_envelope'])('is refused for %s, on a create and a quote, with no row or charge', async (delivery) => {
    const { client, file } = await arrange(9103);
    for (const path of ['/v1/signature_requests', '/v1/quotes']) {
      const refused = await client.post(path, { json: { file, delivery, signer: { address: ADDRESS } } });
      expect([refused.status, refused.body['error']]).toEqual([400, expect.objectContaining({ code: 'parameter_missing', param: 'signer.name' })]);
    }
    expect(await app.sql('select id from requests')).toEqual([]);
    expect(await app.sql('select id from ledger_entries')).toEqual([]);
  });

  it('is not made by sending a blank name', async () => {
    const { client, file } = await arrange(9104);
    const refused = await client.post('/v1/signature_requests', { json: { file, signer: { name: '  ' } } });
    expect([refused.status, refused.body['error']]).toEqual([400, expect.objectContaining({ param: 'signer.name' })]);
  });
});
