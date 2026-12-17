// The hand-written down file must undo its migration exactly: applying,
// rolling back and applying again must work and leave no tables behind.
// The role files give dev-only roles no production login, and the 30 s
// session limits to the application logins only.
import { PGlite } from '@electric-sql/pglite';
import { describe, expect, it } from 'vitest';
import { applyDatabase, applyMigrations, applyRoles, rollbackMigration } from '@/database/apply-database';
import { createPGliteRunner } from '@/test-utils/test-database';

// Every login role that is, directly or through other roles, a member of
// the dev-only roles; superusers are members of every role and are left
// out (verify-20, V20-7).
const DEV_ROLE_LOGINS = `
  with recursive members(member) as (
    select m.member from pg_auth_members m where m.roleid in ('pfp_intake_dev'::regrole, 'pfp_admin_dev'::regrole)
    union select m.member from pg_auth_members m join members on m.roleid = members.member
  )
  select r.rolname as name from pg_roles r
  where r.rolcanlogin and not r.rolsuper and (r.oid in (select member from members) or r.rolname in ('pfp_intake_dev', 'pfp_admin_dev'))
  order by 1`;

describe('dev-only roles', () => {
  it('have no login in a database applied for production, and theirs locally', async () => {
    const pg = new PGlite();
    const runner = createPGliteRunner(pg);
    try {
      await applyDatabase(runner, { local: false });
      expect(await runner.query(DEV_ROLE_LOGINS)).toEqual([]);
      await applyRoles(runner, { local: true });
      expect(await runner.query(DEV_ROLE_LOGINS)).toEqual([{ name: 'pfp_admin_dev_login' }, { name: 'pfp_intake_dev_login' }]);
    } finally {
      await pg.close();
    }
  }, 60_000);
});

// The 30 s session limits for the application logins only (verify-35,
// V35-1). In production a CREATEROLE login, not a superuser, creates the
// roles and runs migrations; Postgres 16 grants it each role it creates
// with admin option. Breaks when that owner gets the limits (a long
// migration statement would be cancelled) or a pfp_*_login loses them.
describe('login session limits', () => {
  it('bound every pfp_*_login and not the CREATEROLE owner that created the roles', async () => {
    const pg = new PGlite();
    const runner = createPGliteRunner(pg);
    try {
      await runner.exec('create role migration_owner login createrole; set role migration_owner');
      await applyRoles(runner, { local: true });
      await runner.exec('reset role');
      const rows = await runner.query<{ login: string; settings: string[] | null }>(`
        select member.rolname as login, settings.setconfig as settings
        from pg_roles member
        left join pg_db_role_setting settings on settings.setrole = member.oid and settings.setdatabase = 0
        where member.rolcanlogin and not member.rolsuper
        order by 1`);
      const limits = ['idle_in_transaction_session_timeout=30s', 'statement_timeout=30s'];
      expect(rows.map((row) => [row.login, [...(row.settings ?? [])].sort()])).toEqual([
        ['migration_owner', []],
        ...['pfp_admin_dev_login', 'pfp_app_login', 'pfp_intake_dev_login', 'pfp_public_login', 'pfp_purge_login', 'pfp_queue_webhooks_login'].map((login) => [login, limits]),
      ]);
    } finally {
      await pg.close();
    }
  }, 60_000);
});

describe('migrations', () => {
  it('rolls every migration back to nothing and applies them again', async () => {
    const pg = new PGlite();
    const runner = createPGliteRunner(pg);
    try {
      await applyDatabase(runner, { local: false });
      await rollbackMigration(runner, '0009_signer_city_state');
      await rollbackMigration(runner, '0008_event_log_position');
      await rollbackMigration(runner, '0007_streaming_pdf');
      await rollbackMigration(runner, '0006_prototype_loop');
      await rollbackMigration(runner, '0005_webhook_delivery_claims');
      await rollbackMigration(runner, '0004_signer_link_id');
      await rollbackMigration(runner, '0003_signature_field_deletion');
      await rollbackMigration(runner, '0002_api_fixes');
      await rollbackMigration(runner, '0001_api');
      await rollbackMigration(runner, '0000_initial');
      const left = await runner.query<{ n: number }>(
        `select count(*)::int as n from pg_tables where schemaname = 'public' and tablename <> '__migrations'`);
      expect(left[0]?.n).toBe(0);
      await applyMigrations(runner);
      const tables = await runner.query<{ n: number }>(`select count(*)::int as n from pg_tables where schemaname = 'public' and tablename <> '__migrations'`);
      expect(tables[0]?.n).toBe(21);
    } finally {
      await pg.close();
    }
  }, 60_000);
});
