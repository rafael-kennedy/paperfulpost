// Verification V2-2 (plan 0002): a session logged in as
// pfp_admin_dev_login, with no SET ROLE, is audited as the local admin.
// Kept in the Postgres suite because PGlite cannot open a session as
// another login.
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { AUDIT_API_KEY_CREATED } from '@/audit/audit-shared';
import { openRaceDatabase, type RaceDatabase } from '@/test-utils/concurrency-database';
import { seedAccount } from '@/seed/scenarios/scenario-builders';

let race: RaceDatabase;

beforeAll(async () => {
  race = await openRaceDatabase();
});

afterAll(async () => {
  await race.close();
});

describe('audit actor for a real admin login', () => {
  it('records admin_dev for pfp_admin_dev_login, with and without SET ROLE', async () => {
    const account = await seedAccount(race.context);
    // No bind parameters, so the simple protocol runs both statements;
    // every value is a generated ID or a literal.
    const create = async (hint: string, setRole: string) => race.callAs({
      login: 'pfp_admin_dev_login', apiKeyHMAC: null,
      text: `${setRole}select admin_create_api_key('${account.accountID}', 'test', 'CLI', 'hmac-${hint}', '${hint}')`,
    });
    expect(await create('aa11', '')).toBeNull();
    expect(await create('bb22', 'set local role pfp_admin_dev; ')).toBeNull();
    const rows = await race.owner(`
      select a.actor_kind from audit_events a join api_keys k on k.id = a.subject_id
      where a.action = $1 and k.key_hint in ('aa11', 'bb22') order by k.key_hint`, [AUDIT_API_KEY_CREATED]);
    expect(rows).toEqual([{ actor_kind: 'admin_dev' }, { actor_kind: 'admin_dev' }]);
  });
});
