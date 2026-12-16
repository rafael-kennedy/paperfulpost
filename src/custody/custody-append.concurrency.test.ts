// Plan 0006, Custody record: two appends racing on one chain cannot both
// take the same seq, and neither is lost. Real parallel connections as the
// real pfp_app login role (PGlite has one connection, so it cannot race).
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { openRaceDatabase, type RaceDatabase } from '@/test-utils/concurrency-database';
import { seedAccount, seedRequest } from '@/seed/scenarios/scenario-builders';

let race: RaceDatabase;

beforeAll(async () => {
  race = await openRaceDatabase();
});

afterAll(async () => {
  await race.close();
});

describe('custody appends under concurrency', () => {
  it('gives 20 parallel appends to one chain 20 distinct, gapless seqs that verify', async () => {
    const account = await seedAccount(race.context);
    const request = await seedRequest(race.context, account, { status: 'awaiting_signer' });
    const outcomes = await Promise.all(Array.from({ length: 20 }, async (_value, index) => race.callAs({
      login: 'pfp_app_login', apiKeyHMAC: account.testKey.hmac,
      text: `select custody_append($1, 'status.advanced', jsonb_build_object('attempt', $2::int))`, params: [request.requestID, index],
    })));
    expect(outcomes).toEqual(Array.from({ length: 20 }, () => null));
    const chain = `request:${request.requestID}`;
    const seqs = await race.owner('select seq from custody_events where chain = $1 order by seq', [chain]);
    expect(seqs.map((row) => row['seq'])).toEqual(Array.from({ length: 20 }, (_value, index) => index + 1));
    expect(await race.owner('select app_custody_first_broken_seq($1) as seq', [chain])).toEqual([{ seq: null }]);
  });
});
