// Idempotency-Key (api.md): a replay answers the first response without
// its links, a changed body is refused, and keys are scoped to the account
// and mode, so two accounts never collide on the same key.
import { describe, expect, it } from 'vitest';
import { generateIdempotencyKey } from '@/idempotency/generate-idempotency-key';
import { idempotencyKeysTable } from '@/idempotency/idempotency-schema';
import { insertGeneratedRow } from '@/seed/insert-generated-row';
import { seedAccount, seedPriceList } from '@/seed/scenarios/scenario-builders';
import { startScenario } from '@/test-utils/scenario';
import { useTestApp } from '@/test-utils/setup-app';
import { createTestClient, errorCode } from '@/test-utils/test-client';
import { makePlainPDF, pdfBlob } from '@/test-utils/make-documents';

const app = useTestApp();

async function arrange() {
  const context = startScenario(app, 51);
  await seedPriceList(context);
  const first = await seedAccount(context);
  const second = await seedAccount(context);
  const pdf = makePlainPDF(2);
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

  it('replays a signer_link rotation without its links, and rotates only once', async () => {
    const { form, first } = await arrange();
    const created = await first.post('/v1/signature_requests', { form: form('Test Signer') });
    const path = `/v1/signature_requests/${String(created.body['id'])}/signer_link`;
    const rotated = await first.post(path, { idempotencyKey: 'rotate-1' });
    expect(rotated.status).toBe(200);
    expect(rotated.body['signer_url']).toMatch(/^https:\/\//u);
    const tokens = await app.sql('select signer_token_hmac, pdf_token_hmac from requests');
    const replay = await first.post(path, { idempotencyKey: 'rotate-1' });
    expect([replay.status, replay.headers.get('idempotent-replayed')]).toEqual([200, 'true']);
    expect(replay.body).toEqual({ ...rotated.body, signer_url: null, pdf_url: null });
    expect(await app.sql('select signer_token_hmac, pdf_token_hmac from requests')).toEqual(tokens);
  });

  // V4-1 (a): the work committed and the response was never saved (here
  // the save's transaction fails). Past the lease, a retry must replay the
  // one request, never create and charge a second.
  it('replays the one request, with one set of charges, when the response was never saved', async () => {
    const { form, first } = await arrange();
    await app.sql(`create function fail_idempotency_save() returns trigger language plpgsql as $$
      begin raise exception 'simulated save failure'; end $$`);
    await app.sql(`create trigger fail_idempotency_save before update on idempotency_keys
      for each row when (new.response_status is not null) execute function fail_idempotency_save()`);
    const crashed = await first.post('/v1/signature_requests', { form: form('Test Signer'), idempotencyKey: 'crashed' });
    await app.sql('drop trigger fail_idempotency_save on idempotency_keys');
    await app.sql('drop function fail_idempotency_save');
    expect(crashed.status).toBe(500);
    app.clock.advance(61_000);
    const retried = await first.post('/v1/signature_requests', { form: form('Test Signer'), idempotencyKey: 'crashed' });
    expect([retried.status, retried.headers.get('idempotent-replayed'), retried.body['signer_url']]).toEqual([201, 'true', null]);
    const requests = await app.sql<{ id: string }>('select id from requests');
    expect(requests).toEqual([{ id: retried.body['id'] }]);
    expect(await app.sql('select distinct request_id from request_charges')).toEqual([{ request_id: retried.body['id'] }]);
    const again = await first.post('/v1/signature_requests', { form: form('Test Signer'), idempotencyKey: 'crashed' });
    expect(again.body).toEqual(retried.body);
  });

  // V4-1 (b): the first attempt is still running when its lease ends. The
  // retry may take the key over, but the first attempt must then fail
  // instead of committing a second request, and its PDF must go.
  it('lets a first attempt held past its lease create nothing once a retry took the key over', async () => {
    const { form, first } = await arrange();
    let reached = (): void => undefined;
    let release = (): void => undefined;
    const reachedHold = new Promise<void>((resolve) => {
      reached = resolve;
    });
    const released = new Promise<void>((resolve) => {
      release = resolve;
    });
    let held = false;
    let dataKeys = 0;
    // The first data key is the uploaded file's, made as the upload
    // streams in, before the key is claimed; the second is the request's.
    app.setVaultInterceptor(async (pathname) => {
      if (held || pathname !== '/data-keys' || (dataKeys += 1) < 2) return;
      held = true;
      reached();
      await released;
    });
    const slow = first.post('/v1/signature_requests', { form: form('Test Signer'), idempotencyKey: 'slow' });
    await reachedHold;
    const early = await first.post('/v1/signature_requests', { form: form('Test Signer'), idempotencyKey: 'slow' });
    expect([early.status, errorCode(early)]).toEqual([409, 'idempotency_key_in_use']);
    app.clock.advance(61_000);
    const retried = await first.post('/v1/signature_requests', { form: form('Test Signer'), idempotencyKey: 'slow' });
    expect([retried.status, retried.headers.get('idempotent-replayed')]).toEqual([201, null]);
    release();
    const late = await slow;
    expect([late.status, errorCode(late)]).toEqual([409, 'idempotency_key_in_use']);
    expect(await app.sql('select id from requests')).toEqual([{ id: retried.body['id'] }]);
    expect(await app.sql('select distinct request_id from request_charges')).toEqual([{ request_id: retried.body['id'] }]);
    // The retry's original, its skeleton and its stamped tail; the late
    // attempt's are removed.
    expect(app.blobs.objects.size).toBe(3);
    const replay = await first.post('/v1/signature_requests', { form: form('Test Signer'), idempotencyKey: 'slow' });
    expect([replay.status, replay.body['id']]).toEqual([201, retried.body['id']]);
  });

  // V4-2: a failure after the commit (the vault opening the metadata to
  // answer) must neither remove the stored PDF of a charged request nor
  // free the key for a second create.
  it('keeps the PDF and replays the one request when the vault fails once after the commit', async () => {
    const { form, first } = await arrange();
    const withMetadata = () => {
      const body = form('Test Signer');
      body.set('metadata[caller_ref]', 'ref-42');
      return body;
    };
    // The first metadata open is the created event's snapshot, inside the
    // commit (unit 4); the second renders the response after it.
    let failed = false;
    let opens = 0;
    app.setVaultInterceptor(async (pathname) => {
      if (failed || pathname !== '/fields/open') return;
      opens += 1;
      if (opens < 2) return;
      failed = true;
      throw new TypeError('vault unreachable');
    });
    const broken = await first.post('/v1/signature_requests', { form: withMetadata(), idempotencyKey: 'vault-once' });
    expect([broken.status, failed]).toEqual([500, true]);
    const [stored] = await app.sql<{ id: string; object_key: string }>('select r.id, f.object_key from requests r join files f on f.id = r.file_id');
    expect(stored === undefined ? false : app.blobs.objects.has(stored.object_key)).toBe(true);
    const retried = await first.post('/v1/signature_requests', { form: withMetadata(), idempotencyKey: 'vault-once' });
    expect([retried.status, retried.headers.get('idempotent-replayed'), retried.body['id']]).toEqual([201, 'true', stored?.id]);
    expect(retried.body['metadata']).toEqual({ caller_ref: 'ref-42' });
    expect(await app.sql('select id from requests')).toHaveLength(1);
  });

  // Plan 0003 (R2-4, R3-3, R4-4, V1-2): delete_data overwrites the body
  // fingerprint, which hashed the signer's name and address, with the
  // route alone; a retry with the same key on the same route still replays
  // the one request, whatever its body.
  it('erases the fingerprint on delete_data, and a same-route retry replays the deleted request without a second create or charge', async () => {
    const { form, first } = await arrange();
    const created = await first.post('/v1/signature_requests', { form: form('Test Signer'), idempotencyKey: 'erase-1' });
    const id = String(created.body['id']);
    expect((await first.post(`/v1/signature_requests/${id}/cancel`)).status).toBe(200);
    expect((await first.post(`/v1/signature_requests/${id}/delete_data`)).status).toBe(200);
    expect(await app.sql(`select request_sha256 from idempotency_keys where key = 'erase-1'`)).toEqual([{ request_sha256: 'deleted:POST /v1/signature_requests' }]);
    const charges = await app.sql('select * from request_charges order by line');

    for (const name of ['Test Signer', 'Other Signer']) {
      const retried = await first.post('/v1/signature_requests', { form: form(name), idempotencyKey: 'erase-1' });
      expect([retried.status, retried.headers.get('idempotent-replayed'), retried.body['id'], retried.body['data_deleted']]).toEqual([201, 'true', id, true]);
    }
    expect(await app.sql('select id from requests')).toEqual([{ id }]);
    expect(await app.sql('select * from request_charges order by line')).toEqual(charges);
  });

  // V1-2: the sentinel keeps the route, so a deleted request's key reused
  // on another route is refused as before deletion, and the other route's
  // work does not silently not happen.
  it('refuses a deleted request\'s key on another route with idempotency_key_reused', async () => {
    const { form, first } = await arrange();
    const deleted = String((await first.post('/v1/signature_requests', { form: form('Test Signer'), idempotencyKey: 'erase-2' })).body['id']);
    expect((await first.post(`/v1/signature_requests/${deleted}/cancel`, { idempotencyKey: 'erase-cancel' })).status).toBe(200);
    expect((await first.post(`/v1/signature_requests/${deleted}/delete_data`)).status).toBe(200);
    const open = String((await first.post('/v1/signature_requests', { form: form('Test Signer') })).body['id']);

    for (const key of ['erase-2', 'erase-cancel']) {
      const cancel = await first.post(`/v1/signature_requests/${open}/cancel`, { idempotencyKey: key });
      expect([cancel.status, errorCode(cancel)]).toEqual([409, 'idempotency_key_reused']);
    }
    const create = await first.post('/v1/signature_requests', { form: form('Test Signer'), idempotencyKey: 'erase-cancel' });
    expect([create.status, errorCode(create)]).toEqual([409, 'idempotency_key_reused']);
    expect(await app.sql('select status from requests where id = $1', [open])).toEqual([{ status: 'awaiting_signer' }]);
    expect(await app.sql('select id from requests')).toHaveLength(2);
  });

  // Plan 0003 (R3-5, R4-5): expired rows go when the account and mode next
  // claim a key, with no cron; unexpired rows and other accounts' stay.
  it('removes expired rows of the claiming account and mode on claim, and leaves the rest', async () => {
    const context = startScenario(app, 52);
    await seedPriceList(context);
    const owner = await seedAccount(context);
    const other = await seedAccount(context);
    const now = app.clock.now().getTime();
    const row = (accountID: string, expiresIn: number) => generateIdempotencyKey({
      accountID, createdAt: new Date(now - 60_000), expiresAt: new Date(now + expiresIn),
    }, context.rng);
    const expired = [row(owner.accountID, -1000), row(owner.accountID, -5000)];
    const kept = [row(owner.accountID, 60_000), row(other.accountID, -1000)];
    for (const key of [...expired, ...kept]) await insertGeneratedRow(context.sql, idempotencyKeysTable, key);

    const body = new FormData();
    body.set('file', pdfBlob(makePlainPDF(1)));
    body.set('signer[name]', 'Test Signer');
    const created = await createTestClient(app, owner.testKey.raw).post('/v1/signature_requests', { form: body, idempotencyKey: 'claim-cleans' });
    expect(created.status, JSON.stringify(created.body)).toBe(201);
    const left = await app.sql<{ id: string }>(`select id from idempotency_keys where key <> 'claim-cleans' order by id`);
    expect(left.map((entry) => entry.id)).toEqual(kept.map((key) => key.id).sort());
  });
});
