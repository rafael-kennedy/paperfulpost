// File metadata (V3-6) is sealed under the file's own key, also in a saved
// idempotent response. delete_data drops that key, so the file then shows
// no metadata, and a replay of its create shows the file as it is now.
import { describe, expect, it } from 'vitest';
import { seedAccount, seedPriceList } from '@/seed/scenarios/scenario-builders';
import { startScenario } from '@/test-utils/scenario';
import { useTestApp } from '@/test-utils/setup-app';
import { createTestClient } from '@/test-utils/test-client';
import { buildTestPDF, pdfBlob } from '@/test-utils/test-pdf';

const app = useTestApp();

describe('file metadata', () => {
  it('is returned and replayed while the file lives, and gone after delete_data', async () => {
    const context = startScenario(app, 91);
    await seedPriceList(context);
    const client = createTestClient(app, (await seedAccount(context)).testKey.raw);
    const pdf = await buildTestPDF(1);
    const upload = () => {
      const form = new FormData();
      form.set('file', pdfBlob(pdf));
      form.set('metadata[batch]', 'onboarding-7');
      return { form, idempotencyKey: 'file-1' };
    };
    const created = await client.post('/v1/files', upload());
    expect([created.status, created.body['metadata']]).toEqual([201, { batch: 'onboarding-7' }]);
    const fileID = String(created.body['id']);
    expect(JSON.stringify(await app.sql('select f.metadata_sealed, i.response_sealed from files f, idempotency_keys i'))).not.toContain('onboarding-7');
    expect((await client.post('/v1/files', upload())).body).toEqual(created.body);

    const request = await client.post('/v1/signature_requests', { json: { file: fileID, signer: { name: 'Test Signer' } } });
    expect((await client.post(`/v1/signature_requests/${String(request.body['id'])}/cancel`)).status).toBe(200);
    expect((await client.post(`/v1/signature_requests/${String(request.body['id'])}/delete_data`)).status).toBe(200);

    const after = { ...created.body, deleted: true, metadata: {} };
    expect((await client.get(`/v1/files/${fileID}`)).body).toEqual(after);
    const replay = await client.post('/v1/files', upload());
    expect([replay.status, replay.body]).toEqual([201, after]);
  });
});
