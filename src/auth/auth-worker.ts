// The auth Worker (workers/auth/wrangler.jsonc): no route and workers_dev
// off, reached only through the API Worker's AUTH service binding for
// /auth/*. It alone connects as pfp_auth, holds the password pepper and
// renders the sign up, sign in and reset pages.
import { readWorkerEnv } from '@/env/env-contract';
import type { AuthDeps } from '@/auth/auth-context';
import { createAuthApp } from '@/auth/create-auth-app';
import { readAuthDeps } from '@/auth/read-auth-deps';

type RequestEnv = { readonly deps: AuthDeps };

const authApp = createAuthApp({
  // The fetch handler below puts this request's deps on the Hono env.
  resolveDeps: (env) => (env as RequestEnv).deps,
});

const authWorker: ExportedHandler = {
  fetch: async (request, rawEnv, ctx) => {
    const closers: (() => Promise<void>)[] = [];
    // Work started after the response, which the connections outlive.
    const later: Promise<void>[] = [];
    try {
      const deps = readAuthDeps(readWorkerEnv(rawEnv), (close) => closers.push(close), (work) => later.push(work()));
      return await authApp.fetch(request, { deps } satisfies RequestEnv, ctx);
    } finally {
      ctx.waitUntil(Promise.allSettled(later).then(async () => Promise.all(closers.map(async (close) => close()))));
    }
  },
};

// Workers require a default export (rule 5 waiver).
export default authWorker;
