// The auth Worker's dependencies and its one way into the database: a
// transaction as pfp_auth, which reaches rows only through the
// auth_* definer functions.
import { z } from 'zod';
import type { BotCheck } from '@/bot-check/bot-check-contract';
import { DAY, HOUR, type Clock } from '@/clock/clock-contract';
import { computeHMAC } from '@/crypto/crypto-contract';
import { queryRows, runInTransaction, type AppDatabase, type AppTransaction } from '@/database/database-contract';
import { putDeadlineMarker } from '@/deadlines/deadlines-contract';
import type { EmailProvider } from '@/email/email-contract';
import type { AppEnvName } from '@/env/env-contract';
import type { MarkerStore } from '@/events/events-contract';
import type { AlertCode } from '@/ops-alerts/ops-alerts-shared';
import type { RateLimiter } from '@/rate-limits/rate-limits-contract';
import type { VaultClient } from '@/vault/vault-contract';
import type { SQL } from 'drizzle-orm';

type AuthSecrets = {
  readonly passwordPepper: string;
  readonly sessionPepper: string;
  readonly emailTokenPepper: string;
  // AES-256 key (base64url) for the sign up link and the pending address
  // of an email change.
  readonly signUpLinkKey: string;
  // The test key made at sign up is stored as HMAC(API_KEY_PEPPER, key),
  // as every key is.
  readonly apiKeyPepper: string;
};

export type AuthDeps = {
  readonly appEnv: AppEnvName;
  // The app origin: the only Origin a POST is taken from, and the origin
  // of every emailed link.
  readonly appOrigin: string;
  readonly database: AppDatabase;
  readonly clock: Clock;
  readonly vault: VaultClient;
  readonly email: EmailProvider;
  readonly botCheck: BotCheck;
  // Null locally, where the pages send the fake check's pass token.
  readonly turnstileSiteKey: string | null;
  readonly rateLimiter: RateLimiter;
  readonly alertOperator: (code: AlertCode) => Promise<unknown>;
  // The DEADLINES KV namespace: markers for the deletion of sessions and
  // emailed tokens.
  readonly deadlines: MarkerStore;
  // The built auth pages (Vite's dist-auth/), by path.
  readonly assets: (request: Request) => Promise<Response>;
  readonly secrets: AuthSecrets;
  // Starts work the response does not wait for (the Worker keeps it alive
  // with waitUntil), so its time cannot tell one caller's answer from
  // another's.
  readonly runAfterResponse: (work: () => Promise<void>) => void;
};

export async function runAuthTransaction<T>(deps: Pick<AuthDeps, 'database' | 'clock'>, work: (tx: AppTransaction) => Promise<T>): Promise<T> {
  return runInTransaction(deps.database, { role: 'pfp_auth', apiKeyHMAC: null, clockOverride: deps.clock.override() }, work);
}

// One auth_* function call in its own transaction; rows checked by schema.
export async function callAuthFunction<T>(deps: Pick<AuthDeps, 'database' | 'clock'>, query: SQL, schema: z.ZodType<T>): Promise<T[]> {
  const rows = await runAuthTransaction(deps, async (tx) => queryRows(tx, query));
  return rows.map((row) => schema.parse(row));
}

// When the deadlines pass deletes a written row, counted from its write: a
// session 7 days after its 7-day expiry, an emailed token a day after its
// 1-hour expiry (auth-functions.sql sets both expiries).
const DELETE_AFTER_WRITE_MS = { session: 14 * DAY, email_token: DAY + HOUR } as const;

// An auth_* call that writes a session or an emailed token, with the daily
// marker for that row's deletion put before the commit.
export async function callAuthWriteFunction<T>(
  deps: Pick<AuthDeps, 'database' | 'clock' | 'deadlines'>,
  call: { readonly query: SQL; readonly schema: z.ZodType<T>; readonly writes: keyof typeof DELETE_AFTER_WRITE_MS },
): Promise<T[]> {
  const rows = await runAuthTransaction(deps, async (tx) => {
    const now = deps.clock.now();
    await putDeadlineMarker(deps.deadlines, { dueAt: new Date(now.getTime() + DELETE_AFTER_WRITE_MS[call.writes]), granularity: 'day' }, now);
    return queryRows(tx, call.query);
  });
  return rows.map((row) => call.schema.parse(row));
}

// One auth_* function call whose answer is nothing.
export async function runAuthCall(deps: Pick<AuthDeps, 'database' | 'clock'>, query: SQL): Promise<void> {
  await runAuthTransaction(deps, async (tx) => tx.execute(query));
}

// Emailed link tokens are stored and matched only as this HMAC.
export async function computeEmailTokenHMAC(deps: Pick<AuthDeps, 'secrets'>, purpose: 'reset' | 'change_email', token: string): Promise<string> {
  return computeHMAC(deps.secrets.emailTokenPepper, `${purpose}:${token}`);
}

export async function computeRecoveryCodeHMAC(deps: Pick<AuthDeps, 'secrets'>, userID: string, code: string): Promise<string> {
  return computeHMAC(deps.secrets.sessionPepper, `recovery:${userID}:${code}`);
}

// Rate limit keys name no email or address in the clear.
export async function computeLimitKey(deps: Pick<AuthDeps, 'secrets'>, label: string): Promise<string> {
  return computeHMAC(deps.secrets.emailTokenPepper, `limit:${label}`);
}

// A link on the app origin with its token in the fragment, which browsers
// never send to a server or in a Referer.
export function buildAuthLink(deps: Pick<AuthDeps, 'appOrigin'>, page: string, token: string): string {
  return `${deps.appOrigin}/auth/${page}#token=${encodeURIComponent(token)}`;
}
