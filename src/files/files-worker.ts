// The files Worker (workers/files/wrangler.jsonc): the files origin, which
// serves the stamped PDF and nothing else (create-files-app.ts). It reaches
// the database through Hyperdrive as pfp_public and the vault through a
// service binding.
import { createR2BlobStore } from '@/blobs/blobs-contract';
import { systemClock } from '@/clock/clock-contract';
import { openPostgresDatabase } from '@/database/database-contract';
import {
  hasMethods, readAppEnvName, readBinding, readHyperdriveURL, readRequiredSecret, readRequiredURL, readWorkerEnv, type WorkerEnv,
} from '@/env/env-contract';
import { createFilesApp, type FilesDeps } from '@/files/create-files-app';
import { readRateLimitBindings } from '@/rate-limits/rate-limits-contract';
import { createVaultClient } from '@/vault/vault-contract';

type Fetcher = { fetch: (request: Request) => Promise<Response> };

function readFilesDeps(env: WorkerEnv, onClose: (close: () => Promise<void>) => void): FilesDeps {
  readAppEnvName(env['APP_ENV']);
  const database = openPostgresDatabase(readHyperdriveURL(env, 'DB_PUBLIC'));
  onClose(database.close);
  const vault = readBinding<Fetcher>(env, 'VAULT', hasMethods('fetch'));
  return {
    database: database.database,
    vault: createVaultClient(async (request) => vault.fetch(request)),
    blobs: createR2BlobStore(readBinding(env, 'DOCUMENTS', hasMethods('get', 'put', 'delete', 'createMultipartUpload'))),
    clock: systemClock,
    rateLimiter: readRateLimitBindings(env, ['RL_FILES_CONNECTION']),
    secrets: {
      signerLinkPepper: readRequiredSecret(env['SIGNER_LINK_PEPPER']),
      filesLinkSigningKey: readRequiredSecret(env['FILES_LINK_SIGNING_KEY']),
      staffFilesLinkKey: readRequiredSecret(env['STAFF_FILES_LINK_KEY']),
    },
    appOrigin: readRequiredURL(env['APP_ORIGIN']),
    staffOrigin: readRequiredURL(env['STAFF_ORIGIN']),
  };
}

type RequestDeps = { readonly deps: FilesDeps };

const filesApp = createFilesApp({
  // The fetch handler below puts this request's deps on the Hono env.
  resolveDeps: (c) => (c.env as RequestDeps).deps,
});

const filesWorker: ExportedHandler = {
  fetch: async (request, rawEnv, ctx) => {
    const closers: (() => Promise<void>)[] = [];
    try {
      const deps = readFilesDeps(readWorkerEnv(rawEnv), (close) => closers.push(close));
      return await filesApp.fetch(request, { deps } satisfies RequestDeps, ctx);
    } finally {
      ctx.waitUntil(Promise.all(closers.map(async (close) => close())));
    }
  },
};

// Workers require a default export (rule 5 waiver).
export default filesWorker;
