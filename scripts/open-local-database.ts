// Node-only helpers for the local scripts: a superuser connection to the
// local Postgres and the per-Worker .dev.vars files.
import { existsSync } from 'node:fs';
import { readFile, writeFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import pg from 'pg';
import { z } from 'zod';
import type { SQLRunner } from '@/database/apply-database';

export const LOCAL_DATABASE_NAME = 'paperfulpost';

// pnpm manual sets PFP_MANUAL=1 for setup:local and db:seed, which then
// work on the manual run's own database (scripts/manual-database.cjs).
export function readLocalDatabaseName(): string {
  if (process.env['PFP_MANUAL'] !== '1') return LOCAL_DATABASE_NAME;
  return z.object({ MANUAL_DATABASE_NAME: z.string() }).parse(createRequire(import.meta.url)('./manual-database.cjs')).MANUAL_DATABASE_NAME;
}
// The Workers with a .dev.vars. The api Worker's .dev.vars lets the seed
// hash its test key.
// The webhooks Worker's holds no secret, only the local receiver origin.
// The staff Worker's holds the local stand-in for the Access login,
// DEV_STAFF_EMAIL, and the intake's page code pepper and staff link key.
// The auth Worker's
// holds the sign in peppers and the sign up link key.
export const WORKER_NAMES = ['api', 'vault', 'files', 'webhooks', 'staff', 'auth', 'deadlines'] as const;
export type WorkerName = (typeof WORKER_NAMES)[number];

const LOCAL_HOSTS = new Set(['localhost', '127.0.0.1', '[::1]']);

// The superuser URL, overridable for a Postgres.app or Homebrew install.
// Refuses anything but a local server: these scripts wipe and seed.
export function readSuperuserURL(database: string): string {
  const base = new URL(process.env['LOCAL_POSTGRES_URL'] ?? 'postgres://postgres:postgres@localhost:5432/postgres');
  if (!LOCAL_HOSTS.has(base.hostname)) {
    console.error(`Refusing ${base.hostname}: the local scripts run only against a local Postgres.`);
    process.exit(1);
  }
  base.pathname = `/${database}`;
  return base.toString();
}

export async function openSuperuserClient(database: string): Promise<pg.Client> {
  const client = new pg.Client({ connectionString: readSuperuserURL(database) });
  await client.connect();
  return client;
}

export function createClientRunner(client: pg.Client): SQLRunner {
  return {
    exec: async (statements) => {
      await client.query(statements);
    },
    query: async <Row,>(text: string, params: readonly unknown[] = []) => (await client.query(text, [...params])).rows as Row[],
  };
}

export function devVarsPath(worker: WorkerName): URL {
  return new URL(`../workers/${worker}/.dev.vars`, import.meta.url);
}

export async function readDevVars(worker: WorkerName): Promise<Record<string, string>> {
  const path = devVarsPath(worker);
  if (!existsSync(path)) return {};
  const entries = (await readFile(path, 'utf8')).split('\n')
    .map((line) => /^([A-Z0-9_]+)=(.*)$/u.exec(line.trim()))
    .filter((match) => match !== null)
    .map((match): [string, string] => [match[1] ?? '', match[2] ?? '']);
  return Object.fromEntries(entries);
}

export async function writeDevVars(worker: WorkerName, values: Record<string, string>): Promise<void> {
  const header = '# Local only, written by pnpm setup:local. Never commit.\n';
  await writeFile(devVarsPath(worker), header + Object.entries(values).map(([key, value]) => `${key}=${value}`).join('\n') + '\n');
}
