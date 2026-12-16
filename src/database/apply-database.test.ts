// The hand-written down file must undo its migration exactly: applying,
// rolling back and applying again must work and leave no tables behind.
import { PGlite } from '@electric-sql/pglite';
import { describe, expect, it } from 'vitest';
import { applyDatabase, applyMigrations, rollbackMigration } from '@/database/apply-database';
import { createPGliteRunner } from '@/test-utils/test-database';

describe('migrations', () => {
  it('rolls every migration back to nothing and applies them again', async () => {
    const pg = new PGlite();
    const runner = createPGliteRunner(pg);
    try {
      await applyDatabase(runner, { local: false });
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
