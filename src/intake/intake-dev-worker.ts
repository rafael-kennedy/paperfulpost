// The intake-dev Worker (workers/intake-dev/wrangler.jsonc; plan 0002,
// unit 5p, R4-1). Local only: its config has no env.production block and
// no route, no other config names it, and it refuses to start unless
// APP_ENV is local or test (read-intake-deps.ts). It reaches the database as pfp_intake_dev
// through a local-only login, the vault and the pdf Worker through service
// bindings, R2 and the outbox KV shared with the API's local state, and
// the webhooks queue as a producer.
import zxingReaderWasm from 'zxing-wasm/reader/zxing_reader.wasm';
import { readWorkerEnv } from '@/env/env-contract';
import { createAppError } from '@/errors/app-error';
import { createIntakeDevApp } from '@/intake/create-intake-dev-app';
import { compiledModuleOverrides, createQRDecoder } from '@/intake/decode-qr-crop';
import type { IntakeDeps } from '@/intake/intake-context';
import { readIntakeDeps } from '@/intake/read-intake-deps';

// Wrangler bundles a .wasm import as a compiled module; the package's
// types call it a path, so it is checked here.
function readReaderModule(): WebAssembly.Module {
  const imported: unknown = zxingReaderWasm;
  if (!(imported instanceof WebAssembly.Module)) throw createAppError('ERR_CONFIG_INVALID');
  return imported;
}

const decodeQR = createQRDecoder(compiledModuleOverrides(readReaderModule()));

type RequestDeps = { readonly deps: IntakeDeps };

const intakeApp = createIntakeDevApp({
  // The fetch handler below puts this request's deps on the Hono env.
  resolveDeps: (c) => (c.env as RequestDeps).deps,
});

const intakeDevWorker: ExportedHandler = {
  fetch: async (request, rawEnv, ctx) => {
    const closers: (() => Promise<void>)[] = [];
    try {
      const deps = readIntakeDeps(readWorkerEnv(rawEnv), decodeQR, (close) => closers.push(close));
      return await intakeApp.fetch(request, { deps } satisfies RequestDeps, ctx);
    } finally {
      ctx.waitUntil(Promise.all(closers.map(async (close) => close())));
    }
  },
};

// Workers require a default export (rule 5 waiver).
export default intakeDevWorker;
