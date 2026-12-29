// pnpm deploy:production: the only way code reaches production. Runs on
// the owner's machine with his wrangler login, NEON_OWNER_URL,
// NEON_API_KEY, NEON_PROJECT_ID and CLOUDFLARE_ACCOUNT_ID in his shell,
// never in CI or an agent session (scripts/production-deploy.ts).
import { deployProduction } from './production-deploy.ts';
import { openOwnerDatabase, readOwnerCloudflare, readOwnerNeon, readOwnerURL } from './production-owner-deps.ts';
import { describeStop, refuseOutsideOwnerMachine, runCommand, runVisible } from './production-terminal.ts';

refuseOutsideOwnerMachine('pnpm deploy:production');
readOwnerURL();
try {
  await deployProduction({
    run: runCommand,
    runStep: runVisible,
    cloudflare: await readOwnerCloudflare(),
    neon: readOwnerNeon(),
    openDatabase: openOwnerDatabase,
    repoRoot: new URL('../', import.meta.url),
    now: () => new Date(),
    hasSmokeTestKey: (process.env['PFP_SMOKE_TEST_KEY'] ?? '') !== '',
    sleep: async (ms) => new Promise((resolve) => { setTimeout(resolve, ms); }),
    print: (line) => { console.log(line); },
  });
} catch (error) {
  console.error(`The deploy stopped: ${describeStop(error)}`);
  process.exitCode = 1;
}
