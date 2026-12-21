// The auth Worker's dependencies and its one way into the database: a
// transaction as pfp_auth, which reaches rows only through the
// auth_* definer functions.
import { z } from 'zod';
import type { BotCheck } from '@/bot-check/bot-check-contract';
import type { Clock } from '@/clock/clock-contract';
import { computeHMAC } from '@/crypto/crypto-contract';
import { queryRows, runInTransaction, type AppDatabase, type AppTransaction } from '@/database/database-contract';
import type { EmailProvider } from '@/email/email-contract';
import type { AppEnvName } from '@/env/env-contract';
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
  // The built auth pages (Vite's dist-auth/), by path.
  readonly assets: (request: Request) => Promise<Response>;
  readonly secrets: AuthSecrets;
};

export async function runAuthTransaction<T>(deps: Pick<AuthDeps, 'database' | 'clock'>, work: (tx: AppTransaction) => Promise<T>): Promise<T> {
  return runInTransaction(deps.database, { role: 'pfp_auth', apiKeyHMAC: null, clockOverride: deps.clock.override() }, work);
}

// One auth_* function call in its own transaction; rows checked by schema.
export async function callAuthFunction<T>(deps: Pick<AuthDeps, 'database' | 'clock'>, query: SQL, schema: z.ZodType<T>): Promise<T[]> {
  const rows = await runAuthTransaction(deps, async (tx) => queryRows(tx, query));
  return rows.map((row) => schema.parse(row));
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
