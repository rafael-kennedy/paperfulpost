// The limits that bound how long a transaction can hold the event list's
// horizon, and so every account's GET /v1/events (plan 0002, Deviations,
// "Event log position"). Breaks when runInTransaction stops setting its
// 30 s statement and idle timeouts (verify-34, V34-3), or when a request
// role's login loses the same limits on its own sessions (V34-4).
import { sql } from 'drizzle-orm';
import { describe, expect, it } from 'vitest';
import { DB_ROLES, queryRows } from '@/database/database-contract';
import { useTestApp } from '@/test-utils/setup-app';

const app = useTestApp();

const LIMITS = ['idle_in_transaction_session_timeout=30s', 'statement_timeout=30s'];

describe('transaction and session limits', () => {
  it('sets 30 s statement and idle timeouts inside runInTransaction, for every request role', async () => {
    for (const role of DB_ROLES) {
      const rows = await app.transact({ role, apiKeyHMAC: null }, async (tx) => queryRows(tx,
        sql`select current_setting('statement_timeout') as statement, current_setting('idle_in_transaction_session_timeout') as idle`));
      expect([role, rows]).toEqual([role, [{ statement: '30s', idle: '30s' }]]);
    }
    // Transaction-local: the session keeps its own values afterwards.
    expect(await app.sql(`select current_setting('statement_timeout') as statement`)).toEqual([{ statement: '0' }]);
  });

  it('gives every login of a request role the same limits on its own sessions', async () => {
    const rows = await app.sql<{ login: string; settings: string[] | null }>(`
      select member.rolname as login, settings.setconfig as settings
      from pg_roles member
      left join pg_db_role_setting settings on settings.setrole = member.oid and settings.setdatabase = 0
      where member.rolcanlogin and member.rolname like 'pfp\\_%'
      order by 1`);
    expect(rows.map((row) => row.login)).toEqual([
      'pfp_admin_dev_login', 'pfp_app_login', 'pfp_intake_dev_login', 'pfp_public_login', 'pfp_purge_login', 'pfp_queue_webhooks_login',
    ]);
    for (const row of rows) expect([row.login, [...(row.settings ?? [])].sort()]).toEqual([row.login, LIMITS]);
  });
});
