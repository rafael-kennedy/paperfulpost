// The auth Worker's deps from its env, apart from its entry module so a
// test can read them. The fake bot check is taken only when APP_ENV is not
// production; production needs the Turnstile secret and site key.
import { z } from 'zod';
import { createTurnstileBotCheck, fakeBotCheck } from '@/bot-check/bot-check-contract';
import { systemClock } from '@/clock/clock-contract';
import { decodeBase64URL } from '@/crypto/crypto-contract';
import { readDeadlineMarkerStore } from '@/deadlines/deadlines-contract';
import { openPostgresDatabase } from '@/database/database-contract';
import { readEmailProvider } from '@/email/email-contract';
import { hasMethods, readAppEnvName, readBinding, readHyperdriveURL, readRequiredSecret, readRequiredURL, type WorkerEnv } from '@/env/env-contract';
import { createAppError } from '@/errors/app-error';
import { readOperatorAlertDeps, sendOperatorAlert } from '@/ops-alerts/ops-alerts-contract';
import { readRateLimitBindings } from '@/rate-limits/rate-limits-contract';
import { createVaultClient } from '@/vault/vault-contract';
import type { AuthDeps } from '@/auth/auth-context';

type Fetcher = { fetch: (request: Request) => Promise<Response> };

// A 32-byte AES key, base64url.
function readSealingKey(raw: unknown): string {
  const key = readRequiredSecret(raw);
  if (decodeBase64URL(key).length !== 32) throw createAppError('ERR_CONFIG_INVALID');
  return key;
}

function readTurnstileSiteKey(env: WorkerEnv, production: boolean): string | null {
  if (!production) return null;
  const parsed = z.string().regex(/^[\w-]{10,100}$/u).safeParse(env['TURNSTILE_SITE_KEY']);
  if (!parsed.success) throw createAppError('ERR_CONFIG_INVALID');
  return parsed.data;
}

export function readAuthDeps(
  env: WorkerEnv,
  onClose: (close: () => Promise<void>) => void,
  runAfterResponse: (work: () => Promise<void>) => void,
): AuthDeps {
  const appEnv = readAppEnvName(env['APP_ENV']);
  const production = appEnv === 'production';
  const fetcher = async (request: Request): Promise<Response> => fetch(request);
  const vault = readBinding<Fetcher>(env, 'VAULT', hasMethods('fetch'));
  const assets = readBinding<Fetcher>(env, 'ASSETS', hasMethods('fetch'));
  const alerts = readOperatorAlertDeps(env, { fetcher, clock: systemClock });
  const database = openPostgresDatabase(readHyperdriveURL(env, 'DB_AUTH'));
  onClose(database.close);
  return {
    appEnv,
    appOrigin: readRequiredURL(env['APP_ORIGIN']),
    database: database.database,
    clock: systemClock,
    vault: createVaultClient(async (request) => vault.fetch(request)),
    email: readEmailProvider(env, fetcher),
    botCheck: production ? createTurnstileBotCheck(readRequiredSecret(env['TURNSTILE_SECRET_KEY']), fetcher) : fakeBotCheck,
    turnstileSiteKey: readTurnstileSiteKey(env, production),
    rateLimiter: readRateLimitBindings(env, ['RL_SIGN_UP_IP', 'RL_SIGN_IN_IP', 'RL_SIGN_IN_EMAIL', 'RL_RESET_IP', 'RL_EMAIL_LINK', 'RL_AUTH_EMAIL_IP']),
    alertOperator: async (code) => sendOperatorAlert(alerts, code),
    deadlines: readDeadlineMarkerStore(readBinding(env, 'DEADLINES', hasMethods('get', 'put'))),
    assets: async (request) => assets.fetch(request),
    secrets: {
      passwordPepper: readRequiredSecret(env['PASSWORD_PEPPER']),
      sessionPepper: readRequiredSecret(env['SESSION_PEPPER']),
      emailTokenPepper: readRequiredSecret(env['EMAIL_TOKEN_PEPPER']),
      signUpLinkKey: readSealingKey(env['SIGNUP_LINK_KEY']),
      apiKeyPepper: readRequiredSecret(env['API_KEY_PEPPER']),
    },
    runAfterResponse,
  };
}
