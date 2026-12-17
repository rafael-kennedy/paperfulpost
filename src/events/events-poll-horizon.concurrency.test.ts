// Plan 0002, Deviations, "Event log position" (fixes unit 4's polling):
// an event whose transaction began first but commits after a later one
// must still reach a poller that has already been handed the later one's
// position. On real Postgres, transaction A records an event and stays
// open while B records one and commits; a poll then, and a poll from its
// cursor once A commits, together list every event once, A before B.
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { z } from 'zod';
import { createMemoryBlobStore } from '@/blobs/blobs-contract';
import { systemClock } from '@/clock/clock-contract';
import { runInTransaction } from '@/database/database-contract';
import { createMemoryMarkerStore, recordEvent, type EventDeps } from '@/events/events-contract';
import { createFakeMailProvider } from '@/mail/mail-contract';
import { createPDFWorkerClient } from '@/pdf-worker/pdf-worker-contract';
import { createMemoryRateLimiter } from '@/rate-limits/rate-limits-contract';
import { seedAccount, type SeededAccount } from '@/seed/scenarios/scenario-builders';
import { createAPIApp } from '@/server/create-api-app';
import { openRaceDatabase, type RaceDatabase } from '@/test-utils/concurrency-database';
import { fetchTestAssets, importTestVaultKeys, TEST_API_SECRETS, TEST_ORIGINS } from '@/test-utils/setup-app';
import { createVaultApp } from '@/vault/create-vault-app';
import { createVaultClient } from '@/vault/vault-contract';

let race: RaceDatabase;
const pageSchema = z.object({ data: z.array(z.object({ id: z.string() })) });

beforeAll(async () => {
  race = await openRaceDatabase();
});

afterAll(async () => {
  await race.close();
});

async function buildAPI(): Promise<{ readonly api: API; readonly deps: EventDeps }> {
  const vaultKeys = await importTestVaultKeys({ document: 1, account: 2, webhook: 3 });
  const vaultApp = createVaultApp({ resolveKeys: async () => vaultKeys });
  const vault = createVaultClient(async (request) => vaultApp.fetch(request));
  const blobs = createMemoryBlobStore();
  const outboxMarker = createMemoryMarkerStore();
  const database = race.openDatabase('pfp_app_login');
  const api = createAPIApp({
    resolveDeps: () => ({
      database, publicDatabase: database, assets: fetchTestAssets, vault, blobs, clock: systemClock, outboxMarker,
      pdf: createPDFWorkerClient(async () => new Response(null, { status: 500 })),
      rateLimiter: createMemoryRateLimiter(() => systemClock.now()), fetcher: async () => new Response(null, { status: 500 }),
      origins: TEST_ORIGINS, queue: { sendBatch: async () => undefined }, secrets: TEST_API_SECRETS, mail: createFakeMailProvider({ vault, blobs }),
    }),
  });
  return { api, deps: { vault, clock: systemClock, outboxMarker } };
}

type API = ReturnType<typeof createAPIApp>;

// One GET /v1/events with the account's test key; the listed IDs.
async function poll(api: API, account: SeededAccount, after: string | undefined): Promise<string[]> {
  const query = after === undefined ? '' : `?starting_after=${after}`;
  const response = await api.request(`/v1/events${query}`, { headers: { authorization: `Bearer ${account.testKey.raw}` } });
  expect(response.status).toBe(200);
  return pageSchema.parse(await response.json()).data.map((event) => event.id);
}

// Backends holding a transaction ID: the open writers.
async function countWriters(): Promise<number> {
  const rows = await race.owner('select count(*)::int as n from pg_stat_activity where backend_xid is not null');
  return z.object({ n: z.number() }).parse(rows[0]).n;
}

type Gate = { readonly promise: Promise<void>; readonly open: () => void };

function createGate(): Gate {
  let open = (): void => undefined;
  const promise = new Promise<void>((resolve) => {
    open = resolve;
  });
  return { promise, open };
}

type Writer = { readonly deps: EventDeps; readonly account: SeededAccount };

// Records one account event in its own transaction as pfp_app. The
// transaction calls began once it has begun (its now() is fixed), records
// the event once start resolves, and commits once hold resolves.
async function writeEvent(writer: Writer, steps: { readonly began?: () => void; readonly start?: Promise<void>; readonly hold?: Promise<void> } = {}): Promise<string> {
  const { deps, account } = writer;
  return runInTransaction(race.openDatabase('pfp_app_login'), { role: 'pfp_app', apiKeyHMAC: account.testKey.hmac, clockOverride: null }, async (tx) => {
    steps.began?.();
    await steps.start;
    const recorded = await recordEvent(tx, deps, { type: 'balance.low', owner: { accountID: account.accountID, mode: 'test' }, objectID: account.accountID, apiVersion: '2027-01-15', request: null });
    await steps.hold;
    return recorded.eventID;
  });
}

describe('GET /v1/events with a transaction that commits late', () => {
  it('lists the late event after the cursor a poll handed out while it was open', async () => {
    const account = await seedAccount(race.context);
    const { api, deps } = await buildAPI();
    const first = await writeEvent({ deps, account });
    const hold = createGate();
    // A begins, takes its transaction ID and created_at, and stays open.
    const late = writeEvent({ deps, account }, { hold: hold.promise });
    await waitFor(async () => (await countWriters()) === 1);
    // B begins after A and commits first.
    const early = await writeEvent({ deps, account });

    let before: string[];
    try {
      before = await poll(api, account, undefined);
    } finally {
      hold.open();
    }
    const lateID = await late;
    const after = await poll(api, account, before.at(-1));
    // Under (created_at, id) alone the first poll lists B, and A, which
    // sorts before B, is never listed from that cursor.
    expect([...before, ...after]).toEqual([first, lateID, early]);
    // B is committed but waits for A, which could still land before it.
    expect(before).toEqual([first]);
    expect(await poll(api, account, after.at(-1))).toEqual([]);
  });
});

describe('GET /v1/events with a transaction that writes late', () => {
  it('lists an event written after a committed one, but stamped earlier, after it', async () => {
    const account = await seedAccount(race.context);
    const { api, deps } = await buildAPI();
    const began = createGate();
    const start = createGate();
    const hold = createGate();
    const commitB = createGate();
    // A begins first, so its created_at is the earlier one, but takes its
    // transaction ID only when it writes, after B has taken its own.
    const late = writeEvent({ deps, account }, { began: began.open, start: start.promise, hold: hold.promise });
    let before: string[];
    let earlyID: string;
    try {
      await began.promise;
      const early = writeEvent({ deps, account }, { hold: commitB.promise });
      await waitFor(async () => (await countWriters()) === 1);
      start.open();
      await waitFor(async () => (await countWriters()) === 2);
      commitB.open();
      earlyID = await early;
      before = await poll(api, account, undefined);
    } finally {
      for (const gate of [start, commitB, hold]) gate.open();
    }
    // B is committed and below A's ID, so it is listed while A is open.
    expect(before).toEqual([earlyID]);
    const lateID = await late;
    const after = await poll(api, account, before.at(-1));
    // Ordered by (created_at, id), A would sort before B and be skipped.
    expect([...before, ...after]).toEqual([earlyID, lateID]);
  });
});

async function waitFor(check: () => Promise<boolean>): Promise<void> {
  for (let tries = 0; tries < 200; tries += 1) {
    if (await check()) return;
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
  throw new TypeError('waitFor: condition never held');
}
