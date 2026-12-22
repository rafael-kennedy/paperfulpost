// pnpm production:provision: creates the production resources once, on
// the owner's machine, with his Cloudflare credentials and NEON_OWNER_URL
// from his shell (docs/runbooks/first-deploy.md). Safe to run again.
//
//   pnpm production:provision [--renew-admin-url]
import { openOwnerDatabase, readOwnerCloudflare, readOwnerURL } from './production-owner-deps.ts';
import { provisionProduction } from './production-provisioning.ts';
import { askOnTerminal, describeStop, refuseOutsideOwnerMachine } from './production-terminal.ts';

refuseOutsideOwnerMachine('pnpm production:provision');
const ownerURL = readOwnerURL();
const cloudflare = await readOwnerCloudflare();
const database = await openOwnerDatabase();
try {
  await provisionProduction({
    cloudflare,
    runner: database.runner,
    ownerURL,
    workersRoot: new URL('../workers/', import.meta.url),
    ask: askOnTerminal,
    print: (line) => { console.log(line); },
    renewAdminURL: process.argv.includes('--renew-admin-url'),
  });
} catch (error) {
  console.error(`Provisioning stopped: ${describeStop(error)}`);
  process.exitCode = 1;
} finally {
  await database.close();
}
