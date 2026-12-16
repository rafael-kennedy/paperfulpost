// Idempotency-Key (api.md): a replay answers the first response without
// its links, a changed body is refused, and keys are scoped to the account
// and mode, so two accounts never collide on the same key.
import { describe, expect, it } from 'vitest';
import { seedAccount, seedPriceList } from '@/seed/scenarios/scenario-builders';
import { startScenario } from '@/test-utils/scenario';
import { useTestApp } from '@/test-utils/setup-app';
import { createTestClient, errorCode } from '@/test-utils/test-client';
import { buildTestPDF, pdfBlob } from '@/test-utils/test-pdf';

const app = useTestApp();

async function arrange() {
  const context = startScenario(app, 51);
  await seedPriceList(context);
  const first = await seedAccount(context);
  const second = await seedAccount(context);
  const pdf = await buildTestPDF(2);
  const form = (name: string) => {
    const body = new FormData();
    body.set('file', pdfBlob(pdf));
    body.set('signer[name]', name);
    return body;
  };
  return { form, first: createTestClient(app, first.testKey.raw), second: createTestClient(app, second.testKey.raw) };
}

describe('Idempotency-Key', () => {
  it('replays the first response without signer_url and pdf_url, and creates nothing more', async () => {
    const { form, first } = await arrange();
    const created = await first.post('/v1/signature_requests', { form: form('Test Signer'), idempotencyKey: 'create-1' });
    expect(created.status).toBe(201);
    expect(created.body['signer_url']).toMatch(/^https:\/\//u);
    const replay = await first.post('/v1/signature_requests', { form: form('Test Signer'), idempotencyKey: 'create-1' });
    expect(replay.status).toBe(201);
    expect(replay.headers.get('idempotent-replayed')).toBe('true');
    expect(replay.body).toEqual({ ...created.body, signer_url: null, pdf_url: null });
    expect(await app.sql('select id from requests')).toHaveLength(1);
  });

  it('refuses the same key with a different body, and creates nothing', async () => {
    const { form, first } = await arrange();
    await first.post('/v1/signature_requests', { form: form('Test Signer'), idempotencyKey: 'create-2' });
    const changed = await first.post('/v1/signature_requests', { form: form('Other Signer'), idempotencyKey: 'create-2' });
    expect([changed.status, errorCode(changed)]).toEqual([409, 'idempotency_key_reused']);
    expect(await app.sql('select id from requests')).toHaveLength(1);
  });

  it('never collides across accounts: the same key and body create one request each', async () => {
    const { form, first, second } = await arrange();
    const a = await first.post('/v1/signature_requests', { form: form('Test Signer'), idempotencyKey: 'shared-key' });
    const b = await second.post('/v1/signature_requests', { form: form('Test Signer'), idempotencyKey: 'shared-key' });
    expect([a.status, b.status]).toEqual([201, 201]);
    expect(b.headers.get('idempotent-replayed')).toBeNull();
    expect(b.body['id']).not.toBe(a.body['id']);
    expect(b.body['signer_url']).toMatch(/^https:\/\//u);
  });
});
