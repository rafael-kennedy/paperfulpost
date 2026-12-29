// The staff Worker (workers/staff/wrangler.jsonc): the staff console on
// its own host, behind Cloudflare Access (create-staff-app.ts), and the
// real intake. It reaches the database through Hyperdrive as pfp_staff,
// the vault and the pdf Worker through service bindings, R2, and the
// webhooks queue as a producer, and fetches only the Access team's public
// signing keys. Wrangler bundles the zxing reader's .wasm import as a
// compiled module.
import zxingReaderWasm from 'zxing-wasm/reader/zxing_reader.wasm';
import { systemClock } from '@/clock/clock-contract';
import { readWorkerEnv } from '@/env/env-contract';
import { createAppError } from '@/errors/app-error';
import { compiledModuleOverrides, createQRDecoder } from '@/intake/intake-contract';
import { createStaffApp } from '@/staff/create-staff-app';
import type { StaffDeps } from '@/staff/staff-contract';
import { readStaffDeps } from '@/staff/read-staff-deps';
import { createAccessKeyStore } from '@/staff/verify-access-jwt';

// Wrangler bundles a .wasm import as a compiled module; the package's
// types call it a path, so it is checked here.
function readReaderModule(): WebAssembly.Module {
  const imported: unknown = zxingReaderWasm;
  if (!(imported instanceof WebAssembly.Module)) throw createAppError('ERR_CONFIG_INVALID');
  return imported;
}

// One key cache and one decoder per isolate.
const isolate = {
  keys: createAccessKeyStore({ fetcher: async (request) => fetch(request), clock: systemClock }),
  decodeQR: createQRDecoder(compiledModuleOverrides(readReaderModule())),
};

type RequestDeps = { readonly deps: StaffDeps };

const staffApp = createStaffApp({
  // The fetch handler below puts this request's deps on the Hono env.
  resolveDeps: (c) => (c.env as RequestDeps).deps,
});

const staffWorker: ExportedHandler = {
  fetch: async (request, rawEnv, ctx) => {
    const closers: (() => Promise<void>)[] = [];
    try {
      const deps = readStaffDeps(readWorkerEnv(rawEnv), isolate, (close) => closers.push(close));
      return await staffApp.fetch(request, { deps } satisfies RequestDeps, ctx);
    } finally {
      ctx.waitUntil(Promise.all(closers.map(async (close) => close())));
    }
  },
};

// Workers require a default export (rule 5 waiver).
export default staffWorker;
