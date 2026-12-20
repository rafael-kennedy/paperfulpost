// Cursor pagination over rows whose created_at has microseconds, as rows
// written with SQL now() do (V3-3). Paging forward and back must return
// every row exactly once, in the list's order: oldest first for events (the
// polling path), newest first for signature requests.
import { describe, expect, it } from 'vitest';
import { seedAccount, seedEvent, seedPriceList, seedRequest } from '@/seed/scenarios/scenario-builders';
import { startScenario } from '@/test-utils/scenario';
import { useTestApp } from '@/test-utils/setup-app';
import { createTestClient, type TestClient } from '@/test-utils/test-client';

const app = useTestApp();
const ROWS = 7;
const LIMIT = 3;

type Page = { readonly ids: string[]; readonly hasMore: boolean };

async function readPage(client: TestClient, path: string): Promise<Page> {
  const response = await client.get(path);
  expect(response.status, JSON.stringify(response.body)).toBe(200);
  const rows = response.body['data'];
  return { ids: Array.isArray(rows) ? rows.map((row: { id: string }) => row.id) : [], hasMore: response.body['has_more'] === true };
}

// Walks the whole list forward with starting_after, then back from its last
// row with ending_before, and returns both walks in the list's order.
async function walk(client: TestClient, list: string): Promise<{ forward: string[][]; backward: string[] }> {
  const forward: string[][] = [];
  let page = await readPage(client, `${list}?limit=${LIMIT}`);
  forward.push(page.ids);
  // Bounded, so a cursor that never advances fails on content, not a hang.
  while (page.hasMore && forward.length < ROWS) {
    page = await readPage(client, `${list}?limit=${LIMIT}&starting_after=${page.ids.at(-1) ?? ''}`);
    forward.push(page.ids);
  }
  const backward: string[] = [];
  let before = forward.flat().at(-1) ?? '';
  for (let guard = 0; guard < ROWS; guard += 1) {
    page = await readPage(client, `${list}?limit=${LIMIT}&ending_before=${before}`);
    backward.unshift(...page.ids);
    if (!page.hasMore || page.ids[0] === undefined) break;
    before = page.ids[0];
  }
  return { forward, backward };
}

// Every row in the same millisecond, microseconds apart, in an order that is
// not the ID order, so neither a millisecond cursor nor an ID tiebreak alone
// can pass.
async function spreadMicroseconds(table: 'events' | 'requests'): Promise<void> {
  await app.sql(`update ${table} t set created_at = '2026-01-05 14:00:00.123+00'::timestamptz + s.n * interval '1 microsecond'
    from (select id, (row_number() over (order by md5(id))) * 37 % 1000 as n from ${table}) s where s.id = t.id`);
}

describe('cursor pagination', () => {
  it('pages events oldest first and signature requests newest first, each row once', async () => {
    const context = startScenario(app, 81);
    await seedPriceList(context);
    const account = await seedAccount(context);
    const client = createTestClient(app, account.testKey.raw);
    const request = await seedRequest(context, account, { status: 'awaiting_signer' });
    for (let index = 0; index < ROWS; index += 1) await seedEvent(context, request, account);
    for (let index = 1; index < ROWS; index += 1) await seedRequest(context, account, { status: 'awaiting_signer' });
    // As if one transaction wrote every event, so the event log's order
    // also falls to created_at and id.
    await app.sql('update events set transaction_id = (select min(transaction_id) from events)');
    await spreadMicroseconds('events');
    await spreadMicroseconds('requests');

    const events = (await app.sql<{ id: string }>('select id from events order by transaction_id, created_at, id')).map((row) => row.id);
    const requests = (await app.sql<{ id: string }>('select id from requests order by created_at desc, id desc')).map((row) => row.id);
    expect(new Set((await app.sql<{ ms: string }>("select date_trunc('milliseconds', created_at)::text as ms from events")).map((row) => row.ms)).size).toBe(1);

    const eventWalk = await walk(client, '/v1/events');
    expect(eventWalk.forward.map((ids) => ids.length)).toEqual([3, 3, 1]);
    expect(eventWalk.forward.flat()).toEqual(events);
    expect(eventWalk.backward).toEqual(events.slice(0, -1));

    const requestWalk = await walk(client, '/v1/signature_requests');
    expect(requestWalk.forward.map((ids) => ids.length)).toEqual([3, 3, 1]);
    expect(requestWalk.forward.flat()).toEqual(requests);
    expect(requestWalk.backward).toEqual(requests.slice(0, -1));
  });
});
