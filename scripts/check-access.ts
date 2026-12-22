// pnpm check:access: fails unless the Access application in front of the
// staff console is GitHub only, for the staff organization, with sessions
// of at most 24 hours (scripts/production-access.ts). The deploy runs the
// same check; this runs it alone, on the owner's machine.
import { createCloudflareAPI, readCloudflareToken } from './production-apis.ts';
import { reportStaffAccess } from './production-access.ts';
import { readWorkerConfigs } from './production-config.ts';
import { describeStop, readRequiredEnv, refuseOutsideOwnerMachine, runCommand } from './production-terminal.ts';

refuseOutsideOwnerMachine('pnpm check:access');
const accountID = readRequiredEnv('CLOUDFLARE_ACCOUNT_ID', 'your Cloudflare account ID.');
try {
  const cloudflare = createCloudflareAPI({ accountID, token: await readCloudflareToken(runCommand, process.env), fetcher: fetch });
  const passed = await reportStaffAccess(cloudflare, await readWorkerConfigs(new URL('../workers/', import.meta.url)), (line) => { console.log(line); });
  if (!passed) process.exitCode = 1;
} catch (error) {
  console.error(`The Access check stopped: ${describeStop(error)}`);
  process.exitCode = 1;
}
