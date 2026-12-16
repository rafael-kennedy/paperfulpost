// Node-only test database: one PGlite per test file, loaded from a snapshot
// that global setup builds once per schema hash.
import { readFile, writeFile, mkdir, readdir } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { PGlite } from '@electric-sql/pglite';
import { applyDatabase } from '@/database/apply-database';
import type { SQLRunner } from '@/database/sql-runner';
import { generatePlatformSettings } from '@/platform-settings/generate-platform-settings';
import { platformSettingsTable } from '@/platform-settings/platform-settings-schema';
import { createRng } from '@/seed/create-rng';
import { insertGeneratedRow } from '@/seed/insert-generated-row';

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');

export function createPGliteRunner(pg: PGlite): SQLRunner {
  return {
    exec: async (statements) => {
      await pg.exec(statements);
    },
    query: async <Row,>(text: string, params?: readonly unknown[]) => {
      const result = await pg.query<Row>(text, params === undefined ? undefined : [...params]);
      return result.rows;
    },
  };
}

async function listSchemaFiles(directory: string): Promise<string[]> {
  const entries = await readdir(directory, { withFileTypes: true, recursive: true });
  return entries
    .filter((entry) => entry.isFile() && (entry.name.endsWith('.sql') || entry.name === '_journal.json'
      || entry.name === 'apply-database.ts' || entry.name === 'test-database.ts'))
    .map((entry) => path.join(entry.parentPath, entry.name))
    .sort();
}

async function hashSchema(): Promise<string> {
  const hash = createHash('sha256');
  const files = [...(await listSchemaFiles(path.join(repoRoot, 'drizzle'))), ...(await listSchemaFiles(path.join(repoRoot, 'src')))];
  for (const file of files) {
    hash.update(file);
    hash.update(await readFile(file));
  }
  return hash.digest('hex').slice(0, 16);
}

// Applied once: roles, migrations, definitions and the test-only settings row.
export async function buildSnapshot(): Promise<string> {
  const cacheDirectory = path.join(repoRoot, 'node_modules/.cache/paperfulpost');
  const file = path.join(cacheDirectory, `test-db-${await hashSchema()}.tar.gz`);
  try {
    await readFile(file);
    return file;
  } catch {
    // Not cached yet.
  }
  const pg = new PGlite();
  // Local roles too, so tests can act as pfp_admin_dev_login the way
  // `pnpm admin` connects.
  await applyDatabase(createPGliteRunner(pg), { local: true });
  await seedBaseline(pg);
  const dump = await pg.dumpDataDir('gzip');
  await mkdir(cacheDirectory, { recursive: true });
  await writeFile(file, new Uint8Array(await dump.arrayBuffer()));
  await pg.close();
  return file;
}

export async function openSnapshot(file: string): Promise<PGlite> {
  const bytes = await readFile(file);
  return PGlite.create({ loadDataDir: new Blob([bytes]) });
}

// What every test starts from: the settings row, with the test clock
// allowed and live mode off, as in every plan A database.
export async function seedBaseline(pg: PGlite): Promise<void> {
  const row = generatePlatformSettings({ clockOverrideAllowed: true }, createRng(1));
  await insertGeneratedRow(async <Row,>(text: string, params?: unknown[]) => (await pg.query<Row>(text, params)).rows, platformSettingsTable, row);
}
