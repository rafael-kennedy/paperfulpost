// The hand-written down file must undo its migration exactly: applying,
// rolling back and applying again must work and leave no tables behind.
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

describe('migrations', () => {
  it('rolls every migration back to nothing and applies them again', async () => {
    const pg = new PGlite();
    const runner = createPGliteRunner(pg);
    try {
      await applyDatabase(runner, { local: false });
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
