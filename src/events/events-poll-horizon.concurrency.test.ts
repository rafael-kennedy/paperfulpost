// The event log's position: an event whose transaction began first but commits after a later one
// must still reach a poller that has already been handed the later one's
// position. On real Postgres, transaction A records an event and stays
// open while B records one and commits; a poll then, and a poll from its
// cursor once A commits, together list every event once, A before B.
// Also on Postgres 16 (whose index scans cannot skip ahead the way later
// versions' can): a list from the start of the log does not walk the
// account's expired events, because its lower bound is
// an index condition on events_position_idx under row security.
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { z } from 'zod';
import { createMemoryBlobStore } from '@/blobs/blobs-contract';
import { systemClock } from '@/clock/clock-contract';
import { runInTransaction, type AppDatabase } from '@/database/database-contract';
import { createMemoryMarkerStore, recordEvent, type EventDeps } from '@/events/events-contract';
import { createFakeMailProvider } from '@/mail/mail-contract';
import { createPDFWorkerClient } from '@/pdf-worker/pdf-worker-contract';
import { createMemoryRateLimiter } from '@/rate-limits/rate-limits-contract';
import { seedAccount, type SeededAccount } from '@/seed/scenarios/scenario-builders';
import { createAPIApp } from '@/api/create-api-app';
import { openRaceDatabase, type RaceDatabase } from '@/test-utils/concurrency-database';
import { createUnusedPaymentDeps, fetchTestAssets, importTestVaultKeys, TEST_API_SECRETS, TEST_ORIGINS } from '@/test-utils/setup-app';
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

async function buildAPI(database: AppDatabase = race.openDatabase('pfp_app_login')): Promise<{ readonly api: API; readonly deps: EventDeps }> {
  const vaultKeys = await importTestVaultKeys({ document: 1, account: 2, webhook: 3 });
  const vaultApp = createVaultApp({ resolveKeys: async () => vaultKeys });
  const vault = createVaultClient(async (request) => vaultApp.fetch(request));
  const blobs = createMemoryBlobStore();
  const outboxMarker = createMemoryMarkerStore();
  const api = createAPIApp({
    resolveDeps: () => ({
      database, publicDatabase: database, assets: fetchTestAssets, vault, blobs, clock: systemClock, outboxMarker,
      pdf: createPDFWorkerClient(async () => new Response(null, { status: 500 })), auth: async () => new Response(null, { status: 500 }),
      rateLimiter: createMemoryRateLimiter(() => systemClock.now()), fetcher: async () => new Response(null, { status: 500 }),
      appEnv: 'test', origins: TEST_ORIGINS, queue: { sendBatch: async () => undefined }, secrets: TEST_API_SECRETS, mail: createFakeMailProvider({ vault, blobs }), verifyAddress: null,
      ...createUnusedPaymentDeps(database),
    }),
  });
  return { api, deps: { vault, clock: systemClock, outboxMarker, deadlines: createMemoryMarkerStore() } };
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

type PlanNode = { readonly 'Node Type': string; readonly 'Index Name'?: string; readonly 'Index Cond'?: string; readonly 'Shared Hit Blocks': number; readonly 'Shared Read Blocks': number; readonly Plans?: readonly PlanNode[] };

function listNodes(node: PlanNode): PlanNode[] {
  return [node, ...(node.Plans ?? []).flatMap(listNodes)];
}

describe('GET /v1/events from the start of the log', () => {
  it('starts near the retention window: the bound is an index condition under row security, and the account\'s expired events are not read', async () => {
    const account = await seedAccount(race.context);
    const insertEvents = async (label: string, count: number, daysAgo: number): Promise<void> => {
      await race.owner(`insert into events (id, account_id, mode, type, object_id, api_version, created_at)
        select 'evt_${label}' || n, $1, 'test', 'signature_request.created', 'sr_${label}' || n, '2027-01-15', now() - make_interval(days => $2) + n * interval '1 millisecond'
        from generate_series(1, $3) as n`, [account.accountID, daysAgo, count]);
    };
    // Each insert is its own transaction, so expired rows sit below the
    // retained ones in log order, as they do in a real log. With this many
    // retained rows the planner keeps the position index (with 2,000 it
    // took events_account_idx and a sort, which hid a bound applied as a
    // filter).
    await insertEvents('expired', 300000, 40);
    await insertEvents('retained', 30000, 1);
    await race.owner('analyze events');
    const recorded = race.openRecordedDatabase('pfp_app_login');
    const { api } = await buildAPI(recorded.database);
    const listed = await poll(api, account, undefined);
    expect(listed).toEqual(Array.from({ length: 10 }, (_, index) => `evt_retained${String(index + 1)}`));

    // The list statement the route sent, explained as it ran: as pfp_app,
    // under row security, with the same parameters.
    const statement = recorded.statements.find((sent) => sent.text.includes('pg_snapshot_xmin') && sent.text.includes(' limit '));
    if (statement === undefined) throw new TypeError('no list statement was sent');
    const rows = await race.queryAs({ login: 'pfp_app_login', role: 'pfp_app', apiKeyHMAC: account.testKey.hmac, text: `explain (analyze, buffers, format json) ${statement.text}`, params: statement.params });
    const plan = z.array(z.object({ Plan: z.custom<PlanNode>() })).parse(rows[0]?.['QUERY PLAN'])[0]?.Plan;
    if (plan === undefined) throw new TypeError('no plan');
    const scans = listNodes(plan).filter((node) => node['Index Name'] === 'events_position_idx');
    expect(scans.map((node) => /transaction_id >= \$\d+/u.test(node['Index Cond'] ?? ''))).toEqual([true]);
    const buffers = plan['Shared Hit Blocks'] + plan['Shared Read Blocks'];
    expect(buffers).toBeLessThan(200);
  });
});

async function waitFor(check: () => Promise<boolean>): Promise<void> {
  for (let tries = 0; tries < 200; tries += 1) {
    if (await check()) return;
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
  throw new TypeError('waitFor: condition never held');
}
