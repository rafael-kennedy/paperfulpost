// Two live creates whose total exceeds available must not both be charged.
// ledger_append locks the account's balance row, so the second charge
// waits for the first to commit and then sees what is left. The first
// transaction charges and is held open while the second starts on its own
// connection as pfp_app; only once the second waits on the lock does the
// first commit. Real parallel connections as the real login roles.
import { sql } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { seedAccount, seedAPIKey, seedRequest } from '@/seed/scenarios/scenario-builders';
import { seedLiveReadiness } from '@/seed/scenarios/seed-live-readiness';
import { openRaceDatabase, type RaceDatabase, waitForLockWait } from '@/test-utils/concurrency-database';

let race: RaceDatabase;

beforeAll(async () => {
  race = await openRaceDatabase();
});

afterAll(async () => {
  await race.close();
});

describe('two live charges racing for one balance', () => {
  it('charges exactly one and never takes available below zero', async () => {
    await race.owner('update platform_settings set live_mode_enabled = true where id = 1');
    const account = await seedAccount(race.context);
    const liveKey = await seedAPIKey(race.context, account, 'live');
    const first = await seedRequest(race.context, account, { status: 'awaiting_signer', mode: 'live' });
    const second = await seedRequest(race.context, account, { status: 'awaiting_signer', mode: 'live' });
    await seedLiveReadiness(race.context, account, { topUpCents: 300 });
    const charge = `select * from ledger_append($1, 'live', 'charge', -200, $2, null, null, null)`;

    let secondSettled = false;
    let secondCharge: Promise<string | null> = Promise.resolve(null);
    await race.openDatabase('pfp_app_login').transaction(async (tx) => {
      await tx.execute(sql`select set_config('pfp.api_key', ${liveKey.hmac}, true)`);
      await tx.execute(sql.raw(`select * from ledger_append('${account.accountID}', 'live', 'charge', -200, '${first.requestID}', null, null, null)`));
      secondCharge = race.callAs({ login: 'pfp_app_login', apiKeyHMAC: liveKey.hmac, text: charge, params: [account.accountID, second.requestID] }).finally(() => {
        secondSettled = true;
      });
      await waitForLockWait(race, () => secondSettled);
      expect(secondSettled).toBe(false);
    });

    expect(await secondCharge).toBe('ERR_INSUFFICIENT_BALANCE');
    expect(await race.owner(`select available_cents from account_balances where account_id = $1 and mode = 'live'`, [account.accountID]))
      .toEqual([{ available_cents: 100 }]);
    expect(await race.owner(`select request_id from ledger_entries where account_id = $1 and kind = 'charge'`, [account.accountID]))
      .toEqual([{ request_id: first.requestID }]);
  });
});
