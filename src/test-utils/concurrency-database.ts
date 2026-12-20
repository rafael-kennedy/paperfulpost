// Node-only. A fresh database on local Postgres for the concurrency suite,
// reached as the superuser to seed and as the real login roles to race.
import pg from 'pg';
import { drizzle } from 'drizzle-orm/node-postgres';
import { applyDatabase, type SQLRunner } from '@/database/apply-database';
import type { AppDatabase } from '@/database/database-contract';
import { computeHMAC } from '@/crypto/crypto-contract';
import { generatePlatformSettings } from '@/platform-settings/generate-platform-settings';
import { platformSettingsTable } from '@/platform-settings/platform-settings-schema';
import { createRng } from '@/seed/create-rng';
import { insertGeneratedRow } from '@/seed/insert-generated-row';
import { createScenarioContext, type ScenarioContext } from '@/seed/scenarios/scenario-builders';
import { createVaultApp } from '@/vault/create-vault-app';
import { createVaultClient } from '@/vault/vault-contract';
import { importTestVaultKeys, TEST_SECRETS } from '@/test-utils/setup-app';

const DATABASE_NAME = 'paperfulpost_concurrency';

function readServerURL(database: string): string {
  const base = new URL(process.env['LOCAL_POSTGRES_URL'] ?? 'postgres://postgres:postgres@localhost:5432/postgres');
  base.pathname = `/${database}`;
  return base.toString();
}

function loginURL(login: string): string {
  const url = new URL(readServerURL(DATABASE_NAME));
  url.username = login;
  url.password = 'local';
  return url.toString();
}

type RaceCall = { readonly login: string; readonly apiKeyHMAC: string | null; readonly text: string; readonly params?: readonly unknown[] };

type RecordedStatement = { readonly text: string; readonly params: readonly unknown[] };

export type RaceDatabase = {
  readonly context: ScenarioContext;
  readonly owner: (text: string, params?: readonly unknown[]) => Promise<Record<string, unknown>[]>;
  // Runs one call in its own transaction on its own connection, as the
  // given login with the given key HMAC; resolves to the error code or null.
  readonly callAs: (call: RaceCall) => Promise<string | null>;
  // A pooled database as a login role, for running the Workers' own code
  // (runInTransaction) on parallel connections.
  readonly openDatabase: (login: string) => AppDatabase;
  // The same, recording every statement it sends with its parameters.
  readonly openRecordedDatabase: (login: string) => { readonly database: AppDatabase; readonly statements: readonly RecordedStatement[] };
  // Runs one statement as the given login, in a transaction set as
  // runInTransaction sets it (role and key) and rolled back; its rows.
  readonly queryAs: (call: RaceCall & { readonly role: string }) => Promise<Record<string, unknown>[]>;
  readonly close: () => Promise<void>;
};

export async function openRaceDatabase(): Promise<RaceDatabase> {
  const admin = new pg.Client({ connectionString: readServerURL('postgres') });
  await admin.connect();
  await admin.query(`drop database if exists ${DATABASE_NAME} with (force)`);
  await admin.query(`create database ${DATABASE_NAME}`);
  await admin.end();

  const superuser = new pg.Client({ connectionString: readServerURL(DATABASE_NAME) });
  await superuser.connect();
  const runner: SQLRunner = {
    exec: async (statements) => {
      await superuser.query(statements);
    },
    query: async <Row,>(text: string, params: readonly unknown[] = []) => (await superuser.query(text, [...params])).rows as Row[],
  };
  await applyDatabase(runner, { local: true });
  const owner = async (text: string, params: readonly unknown[] = []) => (await superuser.query(text, [...params])).rows as Record<string, unknown>[];
  const vaultKeys = await importTestVaultKeys({ document: 1, account: 2, webhook: 3 });
  const vaultApp = createVaultApp({ resolveKeys: async () => vaultKeys });
  const context = createScenarioContext(async (text, params = []) => (await superuser.query(text, params)).rows as never[], {
    vault: createVaultClient(async (request) => vaultApp.fetch(request)),
    hashAPIKey: async (raw) => computeHMAC(TEST_SECRETS.apiKeyPepper, raw),
    hashLinkToken: async (token) => computeHMAC(TEST_SECRETS.signerLinkPepper, token),
  }, { seed: 20261216, now: new Date() });
  await insertGeneratedRow(context.sql, platformSettingsTable, generatePlatformSettings({}, createRng(1)));

  const pools = new Map<string, pg.Pool>();
  const poolFor = (login: string): pg.Pool => {
    const existing = pools.get(login);
    if (existing !== undefined) return existing;
    const created = new pg.Pool({ connectionString: loginURL(login), max: 8 });
    pools.set(login, created);
    return created;
  };

  return {
    context,
    owner,
    callAs: async ({ login, apiKeyHMAC, text, params = [] }) => {
      const connection = await poolFor(login).connect();
      try {
        await connection.query('begin');
        if (apiKeyHMAC !== null) await connection.query(`select set_config('pfp.api_key', $1, true)`, [apiKeyHMAC]);
        await connection.query(text, [...params]);
        await connection.query('commit');
        return null;
      } catch (error) {
        await connection.query('rollback');
        const message = error instanceof Error ? error.message : '';
        return /^ERR_[A-Z_]+$/u.test(message) ? message : `UNEXPECTED ${message}`;
      } finally {
        connection.release();
      }
    },
    openDatabase: (login) => drizzle({ client: poolFor(login) }),
    openRecordedDatabase: (login) => {
      const statements: RecordedStatement[] = [];
      const logger = { logQuery: (text: string, params: unknown[]) => statements.push({ text, params }) };
      return { database: drizzle({ client: poolFor(login), logger }), statements };
    },
    queryAs: async ({ login, role, apiKeyHMAC, text, params = [] }) => {
      const connection = await poolFor(login).connect();
      try {
        await connection.query('begin');
        await connection.query(`set local role ${role}`);
        await connection.query(`select set_config('pfp.api_key', $1, true)`, [apiKeyHMAC ?? '']);
        return (await connection.query(text, [...params])).rows as Record<string, unknown>[];
      } finally {
        await connection.query('rollback');
        connection.release();
      }
    },
    close: async () => {
      await Promise.all([...pools.values()].map(async (pool) => pool.end()));
      await superuser.end();
    },
  };
}

// Returns once some session waits on a lock, or settled() turns true, or
// after about 5 s: the point at which a race test lets the other side go.
export async function waitForLockWait(race: RaceDatabase, settled: () => boolean): Promise<void> {
  for (let attempt = 0; attempt < 200 && !settled(); attempt += 1) {
    const waiting = await race.owner(`select 1 from pg_stat_activity where datname = current_database() and wait_event_type = 'Lock'`);
    if (waiting.length > 0) return;
    await new Promise((resolve) => setTimeout(resolve, 25));
  }
}
