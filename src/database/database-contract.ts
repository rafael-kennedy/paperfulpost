import { sql, type SQL } from 'drizzle-orm';
import { drizzle } from 'drizzle-orm/node-postgres';
import pg from 'pg';
import type { PgDatabase, PgQueryResultHKT } from 'drizzle-orm/pg-core';
import { z } from 'zod';
import { toAppError } from '@/errors/app-error';

export type AppDatabase = PgDatabase<PgQueryResultHKT>;
export type AppTransaction = Parameters<Parameters<AppDatabase['transaction']>[0]>[0];

export type OpenDatabase = { readonly database: AppDatabase; readonly close: () => Promise<void> };

// A Worker's connection through Hyperdrive: one connection per request.
export function openPostgresDatabase(connectionString: string): OpenDatabase {
  const pool = new pg.Pool({ connectionString, max: 1 });
  return { database: drizzle({ client: pool }), close: async () => pool.end() };
}

// The request roles (plan 0002, role table). pfp_admin_dev and
// pfp_intake_dev (the dev intake Worker, unit 5p) are local only and kept
// out of this list; only src/intake/ names the intake role (a test checks).
export const DB_ROLES = ['pfp_app', 'pfp_public', 'pfp_queue_webhooks', 'pfp_purge'] as const;
export type DBRole = (typeof DB_ROLES)[number] | 'pfp_admin_dev' | 'pfp_intake_dev';

export type TransactionOptions = {
  readonly role: DBRole;
  // HMAC(API_KEY_PEPPER, key) for pfp_app; null for every other role. The
  // database derives account and mode from it (R1-2); nothing else about
  // identity is ever set.
  readonly apiKeyHMAC: string | null;
  // Set only by the test and local clock; production databases ignore it
  // because platform_settings.clock_override_allowed is false there.
  readonly clockOverride: Date | null;
};

// Transactions here are short: slow work (PDFs, mail, webhook sends) runs
// between them. These bound how long an open transaction can hold back the
// event list's horizon (plan 0002, Deviations, "Event log position"): a
// statement ends within STATEMENT_TIMEOUT, and a transaction left waiting
// between statements is ended within IDLE_TIMEOUT.
const STATEMENT_TIMEOUT = '30s';
const IDLE_TIMEOUT = '30s';

const DEADLOCK = '40P01';
const SERIALIZATION = '40001';
const MAX_ATTEMPTS = 3;

// Every database access runs here: one transaction, its role switched, and
// the key HMAC and clock set as transaction-local settings through bound
// parameters.
export async function runInTransaction<T>(
  db: AppDatabase,
  options: TransactionOptions,
  work: (tx: AppTransaction) => Promise<T>,
): Promise<T> {
  for (let attempt = 1; ; attempt += 1) {
    try {
      return await db.transaction(async (tx) => {
        await tx.execute(sql.raw(`set local role ${options.role}`));
        await tx.execute(
          sql`select set_config('pfp.api_key', ${options.apiKeyHMAC ?? ''}, true), set_config('pfp.now', ${options.clockOverride?.toISOString() ?? ''}, true),
            set_config('statement_timeout', ${STATEMENT_TIMEOUT}, true), set_config('idle_in_transaction_session_timeout', ${IDLE_TIMEOUT}, true)`,
        );
        return work(tx);
      });
    } catch (error) {
      if (attempt < MAX_ATTEMPTS && isRetryable(error)) continue;
      throw toAppError(error);
    }
  }
}

function isRetryable(error: unknown): boolean {
  const code = readSQLState(error) ?? readSQLState(readCause(error));
  return code === DEADLOCK || code === SERIALIZATION;
}

function readCause(error: unknown): unknown {
  return typeof error === 'object' && error !== null && 'cause' in error ? error.cause : undefined;
}

function readSQLState(error: unknown): string | undefined {
  if (typeof error !== 'object' || error === null || !('code' in error)) return undefined;
  return typeof error.code === 'string' ? error.code : undefined;
}

// Rows from a function call. Callers validate them with a schema (rule 17).
const executeResultSchema = z.object({ rows: z.array(z.record(z.string(), z.unknown())) });

// Both drivers (pg and PGlite) return { rows }; the shape is checked here,
// the one boundary for raw query results.
export async function queryRows(tx: AppTransaction, query: SQL): Promise<Record<string, unknown>[]> {
  const result: unknown = await tx.execute(query);
  return executeResultSchema.parse(result).rows;
}

// Postgres unique_violation (23505) on the named constraint or index, as
// either driver reports it.
function namesConstraint(error: object, constraint: string): boolean {
  if ('constraint' in error && error.constraint === constraint) return true;
  return 'message' in error && typeof error.message === 'string' && error.message.includes(`"${constraint}"`);
}

export function isUniqueViolation(error: unknown, constraint: string): boolean {
  for (let current: unknown = error, depth = 0; depth < 4 && typeof current === 'object' && current !== null; depth += 1) {
    if (readSQLState(current) === '23505' && namesConstraint(current, constraint)) return true;
    current = readCause(current);
  }
  return false;
}
