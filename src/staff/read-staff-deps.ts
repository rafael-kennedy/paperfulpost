// The staff Worker's deps from its env, apart from its entry module so a
// test can read them. DEV_STAFF_EMAIL, the local stand-in for the Access
// JWT, is refused unless APP_ENV is local, so a deployed Worker that
// carries it answers nothing. Without it the Access application's AUD tag
// and team origin are required.
import { z } from 'zod';
import { systemClock } from '@/clock/clock-contract';
import { openPostgresDatabase } from '@/database/database-contract';
import { hasMethods, readAppEnvName, readBinding, readHyperdriveURL, readRequiredURL, type WorkerEnv } from '@/env/env-contract';
import { createAppError } from '@/errors/app-error';
import { readOperatorAlertDeps, sendOperatorAlert } from '@/ops-alerts/ops-alerts-contract';
import { readRateLimitBindings } from '@/rate-limits/rate-limits-contract';
import type { StaffDeps, StaffIdentitySource } from '@/staff/staff-context';
import type { AccessKeyStore } from '@/staff/verify-access-jwt';

type Fetcher = { fetch: (request: Request) => Promise<Response> };

const devEmailSchema = z.string().regex(/^[^@\s]+@[^@\s]+$/u);
const audienceSchema = z.string().regex(/^[A-Za-z0-9]{16,128}$/u);

function readTeamOrigin(raw: unknown): string {
  const origin = new URL(readRequiredURL(raw));
  if (origin.protocol !== 'https:' || !origin.hostname.endsWith('.cloudflareaccess.com') || origin.origin !== readRequiredURL(raw)) {
    throw createAppError('ERR_CONFIG_INVALID');
  }
  return origin.origin;
}

function readIdentitySource(env: WorkerEnv, keys: AccessKeyStore): StaffIdentitySource {
  const appEnv = readAppEnvName(env['APP_ENV']);
  const devEmail = env['DEV_STAFF_EMAIL'];
  if (devEmail !== undefined) {
    const email = devEmailSchema.safeParse(devEmail);
    if (appEnv !== 'local' || !email.success) throw createAppError('ERR_CONFIG_INVALID');
    return { kind: 'local_dev', email: email.data };
  }
  const audience = audienceSchema.safeParse(env['ACCESS_AUD']);
  if (!audience.success) throw createAppError('ERR_CONFIG_INVALID');
  return { kind: 'access', settings: { audience: audience.data, teamOrigin: readTeamOrigin(env['ACCESS_TEAM_ORIGIN']) }, keys };
}

export function readStaffDeps(env: WorkerEnv, keys: AccessKeyStore, onClose: (close: () => Promise<void>) => void): StaffDeps {
  const identity = readIdentitySource(env, keys);
  const origin = readRequiredURL(env['STAFF_ORIGIN']);
  const assets = readBinding<Fetcher>(env, 'ASSETS', hasMethods('fetch'));
  const rateLimiter = readRateLimitBindings(env, ['RL_STAFF_CONNECTION']);
  const alerts = readOperatorAlertDeps(env, { fetcher: async (request) => fetch(request), clock: systemClock });
  const database = openPostgresDatabase(readHyperdriveURL(env, 'DB_STAFF'));
  onClose(database.close);
  return {
    origin,
    database: database.database,
    clock: systemClock,
    rateLimiter,
    identity,
    alertOperator: async (code, ids) => sendOperatorAlert(alerts, code, ids),
    assets: async (request) => assets.fetch(request),
  };
}
