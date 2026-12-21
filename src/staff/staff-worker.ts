// The staff Worker (workers/staff/wrangler.jsonc): the staff console on
// its own host, behind Cloudflare Access (create-staff-app.ts). It reaches
// the database through Hyperdrive as pfp_staff, and fetches only the
// Access team's public signing keys.
import { systemClock } from '@/clock/clock-contract';
import { readWorkerEnv } from '@/env/env-contract';
import { createStaffApp } from '@/staff/create-staff-app';
import type { StaffDeps } from '@/staff/staff-context';
import { readStaffDeps } from '@/staff/read-staff-deps';
import { createAccessKeyStore } from '@/staff/verify-access-jwt';

// One key cache per isolate.
const accessKeys = createAccessKeyStore({ fetcher: async (request) => fetch(request), clock: systemClock });

type RequestDeps = { readonly deps: StaffDeps };

const staffApp = createStaffApp({
  // The fetch handler below puts this request's deps on the Hono env.
  resolveDeps: (c) => (c.env as RequestDeps).deps,
});

const staffWorker: ExportedHandler = {
  fetch: async (request, rawEnv, ctx) => {
    const closers: (() => Promise<void>)[] = [];
    try {
      const deps = readStaffDeps(readWorkerEnv(rawEnv), accessKeys, (close) => closers.push(close));
      return await staffApp.fetch(request, { deps } satisfies RequestDeps, ctx);
    } finally {
      ctx.waitUntil(Promise.all(closers.map(async (close) => close())));
    }
  },
};

// Workers require a default export (rule 5 waiver).
export default staffWorker;
