// A create racing account close either commits before close begins or is
// refused. The request insert takes the balance row close holds while it
// revokes; whichever holds it first decides. Real parallel connections as
// the real login roles.
import { sql } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { accountSessionsTable, accountUsersTable } from '@/auth/auth-schema';
import { generateAccountSession } from '@/auth/generate-account-session';
import { generateAccountUser } from '@/auth/generate-account-user';
import type { AppTransaction } from '@/database/database-contract';
import { insertGeneratedRow } from '@/seed/insert-generated-row';
import { seedAccount, seedRequest } from '@/seed/scenarios/scenario-builders';
import { openRaceDatabase, type RaceDatabase, waitForLockWait } from '@/test-utils/concurrency-database';

let race: RaceDatabase;

beforeAll(async () => {
  race = await openRaceDatabase();
});

afterAll(async () => {
  await race.close();
});

type Arranged = { readonly accountID: string; readonly keyHMAC: string; readonly sessionHMAC: string; readonly copyRequest: (newID: string) => string };

async function arrange(): Promise<Arranged> {
  const account = await seedAccount(race.context);
  const template = await seedRequest(race.context, account, { status: 'awaiting_signer' });
  const user = generateAccountUser({ accountID: account.accountID }, race.context.rng);
  await insertGeneratedRow(race.context.sql, accountUsersTable, user);
  const sessionHMAC = `close-race-${account.accountID}`;
  await insertGeneratedRow(race.context.sql, accountSessionsTable, generateAccountSession({ userID: user.id, accountID: account.accountID, tokenHMAC: sessionHMAC }, race.context.rng));
  await race.owner(`update account_sessions set revoked_at = null, mfa_verified_at = null, step_up_at = now(), expires_at = now() + interval '1 day',
    idle_expires_at = now() + interval '1 hour' where account_id = $1`, [account.accountID]);
  const [row] = await race.owner(`select string_agg(quote_ident(attname), ', ' order by attnum) as columns from pg_attribute
    where attrelid = 'public.requests'::regclass and attnum > 0 and not attisdropped
      and attname not in ('id', 'signer_token_hmac', 'signer_link_hmac', 'pdf_token_hmac')`);
  const columns = String(row?.['columns']);
  return {
    accountID: account.accountID, keyHMAC: account.testKey.hmac, sessionHMAC,
    copyRequest: (newID) => `insert into requests (id, ${columns}) select '${newID}', ${columns} from requests where id = '${template.requestID}'`,
  };
}

async function beginCloseIn(tx: AppTransaction, sessionHMAC: string): Promise<void> {
  await tx.execute(sql`select set_config('pfp.session', ${sessionHMAC}, true), set_config('pfp.session_mode', 'test', true)`);
  await tx.execute(sql`select account_close_begin()`);
}

describe('a create racing account close', () => {
  it('is refused when close took the balance first', async () => {
    const arranged = await arrange();
    let settled = false;
    let create: Promise<string | null> = Promise.resolve(null);
    await race.openDatabase('pfp_app_login').transaction(async (tx) => {
      await beginCloseIn(tx, arranged.sessionHMAC);
      create = race.callAs({ login: 'pfp_app_login', apiKeyHMAC: arranged.keyHMAC, text: arranged.copyRequest('sr_raceafterclose') }).finally(() => {
        settled = true;
      });
      await waitForLockWait(race, () => settled);
      expect(settled).toBe(false);
    });
    expect(await create).toBe('ERR_ACCOUNT_CLOSED');
    expect(await race.owner(`select id from requests where id = 'sr_raceafterclose'`)).toEqual([]);
  });

  it('commits before close when the create took the balance first, and close then goes ahead', async () => {
    const arranged = await arrange();
    let settled = false;
    let close: Promise<string | null> = Promise.resolve(null);
    await race.openDatabase('pfp_app_login').transaction(async (tx) => {
      await tx.execute(sql`select set_config('pfp.api_key', ${arranged.keyHMAC}, true)`);
      await tx.execute(sql.raw(arranged.copyRequest('sr_racebeforeclose')));
      close = race.openDatabase('pfp_app_login').transaction(async (closeTx) => beginCloseIn(closeTx, arranged.sessionHMAC))
        .then(() => null, (error: unknown) => (error instanceof Error ? error.message : 'unknown'))
        .finally(() => {
          settled = true;
        });
      await waitForLockWait(race, () => settled);
      expect(settled).toBe(false);
    });
    expect(await close).toBeNull();
    expect(await race.owner(`select r.id, a.close_state from requests r join accounts a on a.id = r.account_id where r.id = 'sr_racebeforeclose'`))
      .toEqual([{ id: 'sr_racebeforeclose', close_state: 'closing' }]);
  });
});
