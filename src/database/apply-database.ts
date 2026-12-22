// Node-only. Applies cluster roles, table migrations, then every repeatable
// definition (helpers, policies, functions) in DEFINITION_FILES order.
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import { z } from 'zod';

// What applies schema: a pg client in scripts, PGlite in tests. Workers
// never apply schema.
export type SQLRunner = {
  exec: (statements: string) => Promise<void>;
  query: <Row>(text: string, params?: readonly unknown[]) => Promise<readonly Row[]>;
};

// Canonical SQL definitions, applied in this order after every migration
// run. Policies first need the identity helpers; feature functions and
// triggers then need app_audit. The intake's grants and policies come
// last, since they name the other features' tables and functions.
export const DEFINITION_FILES = [
  'src/database/identity-helpers.sql',
  'src/database/base-policies.sql',
  'src/database/account-policies.sql',
  'src/staff/staff-functions.sql',
  'src/accounts/accounts-functions.sql',
  'src/billing/billing-functions.sql',
  'src/auth/auth-functions.sql',
  'src/legal/legal-functions.sql',
  'src/tasks/tasks-functions.sql',
  'src/payments/payments-functions.sql',
  'src/requests/requests-functions.sql',
  'src/mail/mail-functions.sql',
  'src/deadlines/deadlines-functions.sql',
  'src/postal/postal-functions.sql',
  'src/signer/signer-functions.sql',
  'src/webhooks/webhooks-functions.sql',
  'src/custody/custody-functions.sql',
  'src/intake/intake-functions.sql',
  'src/intake/intake-check-functions.sql',
  'src/originals/originals-functions.sql',
  'src/receipts/receipts-functions.sql',
  'src/admin/admin-functions.sql',
  'src/account-close/account-close-functions.sql',
  'src/deadlines/retention-functions.sql',
] as const;

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');

const journalSchema = z.object({
  entries: z.array(z.object({ tag: z.string() })),
});

async function readRepoFile(relativePath: string): Promise<string> {
  return readFile(path.join(repoRoot, relativePath), 'utf8');
}

export async function applyRoles(runner: SQLRunner, options: { local: boolean }): Promise<void> {
  await runner.exec(await readRepoFile('src/database/create-roles.sql'));
  if (options.local) {
    await runner.exec(await readRepoFile('src/database/create-local-roles.sql'));
  }
  await runner.exec(await readRepoFile('src/database/bound-login-sessions.sql'));
}

// The migration tags, in the order drizzle's journal applies them.
export async function readMigrationTags(): Promise<string[]> {
  const journal = journalSchema.parse(JSON.parse(await readRepoFile('drizzle/meta/_journal.json')));
  return journal.entries.map((entry) => entry.tag);
}

export async function applyMigrations(runner: SQLRunner): Promise<void> {
  await runner.exec('create table if not exists __migrations (tag text primary key, applied_at timestamptz not null default now())');
  const applied = new Set((await runner.query<{ tag: string }>('select tag from __migrations')).map((row) => row.tag));
  for (const tag of await readMigrationTags()) {
    if (applied.has(tag)) continue;
    const migration = await readRepoFile(`drizzle/${tag}.sql`);
    await runner.exec(`begin;\n${migration.replaceAll('--> statement-breakpoint', '')}\ninsert into __migrations (tag) values ('${tag}');\ncommit;`);
  }
}

export async function rollbackMigration(runner: SQLRunner, tag: string): Promise<void> {
  const down = await readRepoFile(`drizzle/down/${tag}.down.sql`);
  await runner.exec(`begin;\n${down}\ndelete from __migrations where tag = '${tag}';\ncommit;`);
}

// Policies and functions are recreated from their canonical files on every
// run, so a grep for a function name finds one definition.
async function applyDefinitions(runner: SQLRunner): Promise<void> {
  await runner.exec(`
    do $$
    declare pol record; f record;
    begin
      for pol in select schemaname, tablename, policyname from pg_policies where schemaname = 'public' loop
        execute format('drop policy %I on %I.%I', pol.policyname, pol.schemaname, pol.tablename);
      end loop;
      for f in
        select pr.oid::regprocedure as signature from pg_proc pr
        join pg_namespace n on n.oid = pr.pronamespace
        where n.nspname = 'public' and pr.prokind = 'f'
      loop
        execute format('drop function %s cascade', f.signature);
      end loop;
    end
    $$;
  `);
  for (const file of DEFINITION_FILES) {
    const body = await readRepoFile(file);
    try {
      await runner.exec(body);
    } catch (error) {
      console.error(`Applying ${file} failed`);
      throw error;
    }
  }
  await runner.exec(`
    do $$
    declare f record;
    begin
      for f in
        select pr.oid::regprocedure as signature, pr.prosecdef from pg_proc pr
        join pg_namespace n on n.oid = pr.pronamespace
        where n.nspname = 'public' and pr.prokind = 'f'
      loop
        if f.prosecdef then
          execute format('alter function %s owner to definer_owner', f.signature);
        end if;
        execute format('revoke execute on function %s from public', f.signature);
        -- Definer functions call helpers (app_raise and other plain
        -- functions) as definer_owner.
        execute format('grant execute on function %s to definer_owner', f.signature);
      end loop;
    end
    $$;
  `);
}

export async function applyDatabase(runner: SQLRunner, options: { local: boolean }): Promise<void> {
  await applyRoles(runner, options);
  await applyMigrations(runner);
  await applyDefinitions(runner);
}
