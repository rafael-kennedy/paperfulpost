// The deploy's Logpush check (scripts/production-logpush.ts), on the
// owner's machine. A non-zero exit stops the deploy, and so does an answer
// it cannot read.
import { createCloudflareAPI, readCloudflareToken } from './production-apis.ts';
import { reportLogpush } from './production-logpush.ts';
import { describeStop, readRequiredEnv, refuseOutsideOwnerMachine, runCommand } from './production-terminal.ts';

refuseOutsideOwnerMachine('check-logpush');
const accountID = readRequiredEnv('CLOUDFLARE_ACCOUNT_ID', 'your Cloudflare account ID.');
try {
  const cloudflare = createCloudflareAPI({ accountID, token: await readCloudflareToken(runCommand, process.env), fetcher: fetch });
  if (!await reportLogpush(cloudflare, (line) => { console.log(line); })) process.exitCode = 1;
} catch (error) {
  console.error(`The Logpush check stopped: ${describeStop(error)}`);
  process.exitCode = 1;
}
