// The limits that bound how long a transaction can hold the event list's
// horizon, and so every account's GET /v1/events. Breaks when runInTransaction stops setting its
// 30 s statement and idle timeouts. The same limits on
// the logins' own sessions are held in apply-database.test.ts.
import { sql } from 'drizzle-orm';
import { describe, expect, it } from 'vitest';
import { DB_ROLES, queryRows } from '@/database/database-contract';
import { useTestApp } from '@/test-utils/setup-app';

const app = useTestApp();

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
});
