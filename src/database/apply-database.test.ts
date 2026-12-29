// The hand-written down file must undo its migration exactly: applying,
// rolling back and applying again must work and leave no tables behind.
// The role files give dev-only roles no production login, and the 30 s
// session limits to the application logins only.
import { PGlite } from '@electric-sql/pglite';
import { describe, expect, it } from 'vitest';
import { applyDatabase, applyMigrations, applyRoles, readMigrationTags, rollbackMigration } from '@/database/apply-database';
import { createPGliteRunner } from '@/test-utils/test-database';

// Every login role that is, directly or through other roles, a member of
// the dev-only roles; superusers are members of every role and are left
// out.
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
      expect(await runner.query(DEV_ROLE_LOGINS)).toEqual([{ name: 'pfp_admin_dev_login' }]);
    } finally {
      await pg.close();
    }
  }, 60_000);
});

// The 30 s session limits for the application logins only. In production a
// CREATEROLE login, not a superuser, creates the roles and runs migrations;
// Postgres 16 grants it each role it creates with admin option. Breaks when
// that owner gets the limits (a long migration statement would be cancelled)
// or a pfp_*_login loses them.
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
        ...['pfp_admin_dev_login', 'pfp_app_login', 'pfp_auth_login', 'pfp_deadlines_login', 'pfp_provider_login', 'pfp_public_login', 'pfp_purge_login', 'pfp_queue_webhooks_login', 'pfp_staff_login'].map((login) => [login, limits]),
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
      // Newest first, each down file undoing exactly its own migration.
      for (const tag of (await readMigrationTags()).reverse()) await rollbackMigration(runner, tag);
      const left = await runner.query<{ n: number }>(
        `select count(*)::int as n from pg_tables where schemaname = 'public' and tablename <> '__migrations'`);
      expect(left[0]?.n).toBe(0);
      await applyMigrations(runner);
      const tables = await runner.query<{ n: number }>(`select count(*)::int as n from pg_tables where schemaname = 'public' and tablename <> '__migrations'`);
      expect(tables[0]?.n).toBe(43);
    } finally {
      await pg.close();
    }
  }, 60_000);

  it('give each person holding one of the old work roles the one staff role, back and forth, and nothing to one whose grants were all revoked', async () => {
    const pg = new PGlite();
    const runner = createPGliteRunner(pg);
    try {
      await applyDatabase(runner, { local: false });
      await rollbackMigration(runner, '0024_simpler_intake');
      await runner.exec(`
        insert into staff (id, email) values ('stf_several', 'several@example.com'), ('stf_revoked', 'revoked@example.com'), ('stf_owner', 'owner@example.com');
        insert into staff_roles (staff_id, role, granted_at, revoked_at) values
          ('stf_several', 'receiver', '2026-01-01', null), ('stf_several', 'verifier', '2026-01-01', null), ('stf_several', 'custodian', '2026-02-01', null),
          ('stf_revoked', 'receiver', '2026-01-01', '2026-01-02'), ('stf_revoked', 'attester', '2026-01-01', '2026-01-02'),
          ('stf_owner', 'admin', '2026-01-01', null);`);
      const readRoles = async () => runner.query<{ staff_id: string; role: string; granted: string }>(
        'select staff_id, role, granted_at::date::text as granted from staff_roles order by staff_id, role');
      const migrated = [{ staff_id: 'stf_owner', role: 'admin', granted: '2026-01-01' }, { staff_id: 'stf_several', role: 'staff', granted: '2026-01-01' }];
      await applyMigrations(runner);
      expect(await readRoles()).toEqual(migrated);
      await rollbackMigration(runner, '0024_simpler_intake');
      expect((await readRoles()).map((row) => row.role)).toEqual(['admin', 'receiver']);
      await applyMigrations(runner);
      expect(await readRoles()).toEqual(migrated);
    } finally {
      await pg.close();
    }
  }, 60_000);
});
