// The staff Worker's deps from its env, apart from its entry module so a
// test can read them. DEV_STAFF_EMAIL, the local stand-in for the Access
// JWT, is refused unless APP_ENV is local, so a deployed Worker that
// carries it answers nothing. Without it the Access application's AUD tag
// and team origin are required.
import { z } from 'zod';
import { createR2BlobStore } from '@/blobs/blobs-contract';
import { systemClock } from '@/clock/clock-contract';
import { openPostgresDatabase } from '@/database/database-contract';
import {
  hasMethods, readAppEnvName, readBinding, readHyperdriveURL, readRequiredSecret, readRequiredURL, type WorkerEnv,
} from '@/env/env-contract';
import { readDeadlineMarkerStore } from '@/deadlines/deadlines-contract';
import { createAppError } from '@/errors/app-error';
import { createKVMarkerStore } from '@/events/events-contract';
import { readOperatorAlertDeps, sendOperatorAlert } from '@/ops-alerts/ops-alerts-contract';
import { createPDFWorkerClient } from '@/pdf-worker/pdf-worker-contract';
import { createBindingQueue } from '@/queues/queues-contract';
import { readRateLimitBindings } from '@/rate-limits/rate-limits-contract';
import type { StaffDeps, StaffIdentitySource } from '@/staff/staff-contract';
import type { AccessKeyStore } from '@/staff/verify-access-jwt';
import { createVaultClient } from '@/vault/vault-contract';
import type { WebhookMessage } from '@/webhooks/webhooks-contract';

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

// What the intake reaches: the vault and the pdf Worker through service
// bindings, R2, the webhooks queue and its outbox KV, and the files origin
// its document views link to.
function readIntakeBindings(env: WorkerEnv): Omit<StaffDeps, 'origin' | 'database' | 'clock' | 'rateLimiter' | 'identity' | 'alertOperator' | 'assets' | 'decodeQR'> {
  const vault = readBinding<Fetcher>(env, 'VAULT', hasMethods('fetch'));
  const pdf = readBinding<Fetcher>(env, 'PDF', hasMethods('fetch'));
  return {
    vault: createVaultClient(async (request) => vault.fetch(request)),
    pdf: createPDFWorkerClient(async (request) => pdf.fetch(request)),
    blobs: createR2BlobStore(readBinding(env, 'DOCUMENTS', hasMethods('get', 'put', 'delete'))),
    queue: createBindingQueue<WebhookMessage>(readBinding(env, 'WEBHOOK_QUEUE', hasMethods('sendBatch'))),
    outboxMarker: createKVMarkerStore(readBinding(env, 'OUTBOX_STATE', hasMethods('get', 'put'))),
    deadlines: readDeadlineMarkerStore(readBinding(env, 'DEADLINES', hasMethods('get', 'put'))),
    filesOrigin: readRequiredURL(env['FILES_ORIGIN']),
    secrets: {
      pageCodePepper: readRequiredSecret(env['PAGE_CODE_PEPPER']),
      staffFilesLinkKey: readRequiredSecret(env['STAFF_FILES_LINK_KEY']),
      apiKeyPepper: readRequiredSecret(env['API_KEY_PEPPER']),
    },
  };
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

// What the Worker module holds once per isolate: the Access key cache and
// the QR decoder over its bundled wasm.
type IsolateParts = { readonly keys: AccessKeyStore; readonly decodeQR: StaffDeps['decodeQR'] };

export function readStaffDeps(env: WorkerEnv, isolate: IsolateParts, onClose: (close: () => Promise<void>) => void): StaffDeps {
  const identity = readIdentitySource(env, isolate.keys);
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
    ...readIntakeBindings(env),
    decodeQR: isolate.decodeQR,
  };
}
