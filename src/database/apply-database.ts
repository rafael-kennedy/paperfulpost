// Node-only. Applies cluster roles, table migrations, then every repeatable
// definition (helpers, policies, functions) in registry order.
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import { z } from 'zod';
import type { SQLRunner } from '@/database/sql-runner';
import { DEFINITION_FILES } from '@/database/definitions-registry';

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');

const journalSchema = z.object({
  entries: z.array(z.object({ idx: z.number(), tag: z.string() })),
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

export async function applyMigrations(runner: SQLRunner): Promise<void> {
  await runner.exec('create table if not exists __migrations (tag text primary key, applied_at timestamptz not null default now())');
  const journal = journalSchema.parse(JSON.parse(await readRepoFile('drizzle/meta/_journal.json')));
  const applied = new Set((await runner.query<{ tag: string }>('select tag from __migrations')).map((row) => row.tag));
  for (const entry of journal.entries) {
    if (applied.has(entry.tag)) continue;
    const migration = await readRepoFile(`drizzle/${entry.tag}.sql`);
    await runner.exec(`begin;\n${migration.replaceAll('--> statement-breakpoint', '')}\ninsert into __migrations (tag) values ('${entry.tag}');\ncommit;`);
  }
}

export async function rollbackMigration(runner: SQLRunner, tag: string): Promise<void> {
  const down = await readRepoFile(`drizzle/down/${tag}.down.sql`);
  await runner.exec(`begin;\n${down}\ndelete from __migrations where tag = '${tag}';\ncommit;`);
}

// Policies and functions are recreated from their canonical files on every
// run, so a grep for a function name finds one definition.
export async function applyDefinitions(runner: SQLRunner): Promise<void> {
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
