// R3-2, V3-2: a metadata update that reads a request just before
// delete_data commits must not write the metadata and its index HMACs back
// afterwards. The update is held inside its transaction (at the vault call
// between its read and its write) while delete_data runs on another
// connection, as pfp_app through the real API code.
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createMemoryBlobStore } from '@/blobs/blobs-contract';
import { createMemoryMarkerStore } from '@/events/events-contract';
import { createFakeMailProvider } from '@/mail/mail-contract';
import { systemClock } from '@/clock/clock-contract';
import { createMemoryRateLimiter } from '@/rate-limits/rate-limits-contract';
import { seedAccount, seedRequest } from '@/seed/scenarios/scenario-builders';
import { createAPIApp } from '@/server/create-api-app';
import { createPDFApp } from '@/pdf-worker/create-pdf-app';
import { createPDFWorkerClient } from '@/pdf-worker/pdf-worker-contract';
import { openRaceDatabase, type RaceDatabase } from '@/test-utils/concurrency-database';
import { fetchTestAssets, importTestVaultKeys, TEST_API_SECRETS, TEST_ORIGINS } from '@/test-utils/setup-app';
import { createVaultApp } from '@/vault/create-vault-app';
import { createVaultClient } from '@/vault/vault-contract';

let race: RaceDatabase;

beforeAll(async () => {
  race = await openRaceDatabase();
});

afterAll(async () => {
  await race.close();
});

// A vault whose field sealing waits for release() once armed, so the
// metadata transaction can be paused between its read and its write.
async function createGatedVault() {
  const vaultApp = createVaultApp({ resolveKeys: async () => importTestVaultKeys({ document: 1, account: 2, webhook: 3 }) });
  let armed = false;
  let reached = (): void => undefined;
  let release = (): void => undefined;
  const reachedGate = new Promise<void>((resolve) => {
    reached = resolve;
  });
  const opened = new Promise<void>((resolve) => {
    release = resolve;
  });
  const vault = createVaultClient(async (request) => {
    if (armed && new URL(request.url).pathname === '/fields/seal') {
      reached();
      await opened;
    }
    return vaultApp.fetch(request);
  });
  return { vault, arm: () => { armed = true; }, reachedGate, release };
}

async function waitForLockWait(settled: () => boolean): Promise<void> {
  for (let attempt = 0; attempt < 200 && !settled(); attempt += 1) {
    const waiting = await race.owner(`select 1 from pg_stat_activity where datname = current_database() and wait_event_type = 'Lock'`);
    if (waiting.length > 0) return;
    await new Promise((resolve) => setTimeout(resolve, 25));
  }
}

describe('metadata update racing delete_data', () => {
  it('leaves the request deleted, with no metadata and no index rows', async () => {
    const account = await seedAccount(race.context);
    const request = await seedRequest(race.context, account, { status: 'completed', metadata: { ref: 'race-me' } });
    const gated = await createGatedVault();
    const pdfApp = createPDFApp();
    const api = createAPIApp({
      resolveDeps: () => ({
        database: race.openDatabase('pfp_app_login'), publicDatabase: race.openDatabase('pfp_public_login'), assets: fetchTestAssets, vault: gated.vault, pdf: createPDFWorkerClient(async (pdfRequest) => pdfApp.fetch(pdfRequest)), blobs: createMemoryBlobStore(), clock: systemClock,
        rateLimiter: createMemoryRateLimiter(() => new Date()), fetcher: async () => Promise.reject(new TypeError('no network')), origins: TEST_ORIGINS,
        queue: { sendBatch: async () => undefined }, outboxMarker: createMemoryMarkerStore(), secrets: TEST_API_SECRETS,
        mail: createFakeMailProvider({ vault: gated.vault, blobs: createMemoryBlobStore() }),
      }),
    });
    const post = async (path: string, body?: unknown) => api.request(`https://api.paperfulpost.test${path}`, {
      method: 'POST',
      headers: { authorization: `Bearer ${account.testKey.raw}`, ...(body === undefined ? {} : { 'content-type': 'application/json' }) },
      body: body === undefined ? null : JSON.stringify(body),
    });

    gated.arm();
    const update = post(`/v1/signature_requests/${request.requestID}/metadata`, { metadata: { ref: 'restored' } });
    await gated.reachedGate;
    let deleteSettled = false;
    const deletion = post(`/v1/signature_requests/${request.requestID}/delete_data`).finally(() => {
      deleteSettled = true;
    });
    // Either delete_data finishes while the update is held (the bug) or it
    // waits on the update's row lock (the fix); only then is the update let go.
    await waitForLockWait(() => deleteSettled);
    gated.release();
    const [updated, deleted] = await Promise.all([update, deletion]);

    expect([deleted.status, [200, 409].includes(updated.status)]).toEqual([200, true]);
    expect(await race.owner('select metadata_sealed, data_deleted_at is not null as deleted from requests where id = $1', [request.requestID]))
      .toEqual([{ metadata_sealed: null, deleted: true }]);
    expect(await race.owner('select count(*)::int as n from metadata_index where request_id = $1', [request.requestID])).toEqual([{ n: 0 }]);
  });
});
