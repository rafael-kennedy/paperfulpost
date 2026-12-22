// pnpm sdks:sync [commit]: sends the packages at a commit on origin/main
// (its tip by default) to the public SDK repository as a `sync/<commit>`
// branch, after the owner reads the file list and diff stat and types `y`.
// Runs on the owner's machine only; the token is typed at a hidden prompt
// (scripts/sdks-sync.ts).
import { SDKS_PUSH_URL, syncSDKs } from './sdks-sync.ts';
import { askOnTerminal, describeStop, fail, refuseOutsideOwnerMachine, runCommand } from './production-terminal.ts';

refuseOutsideOwnerMachine('pnpm sdks:sync');
const TOOLS: readonly [string, readonly string[]][] = [['git', ['--version']], ['gitleaks', ['version']], ['tar', ['--version']]];
for (const [tool, args] of TOOLS) {
  const found = await runCommand(tool, args).catch(() => ({ code: 1 }));
  if (found.code !== 0) fail(`pnpm sdks:sync needs ${tool}. Install it and run again.`);
}
const repository = new URL('../', import.meta.url).pathname;
const fetched = await runCommand('git', ['-C', repository, 'fetch', '--quiet', 'origin', 'main']);
if (fetched.code !== 0) fail(`git fetch origin main failed: ${fetched.stderr.trim()}`);
try {
  await syncSDKs(
    { run: runCommand, ask: askOnTerminal, print: (line) => { console.log(line); }, repository, publicURL: SDKS_PUSH_URL },
    { commit: process.argv[2] ?? 'origin/main', mainRef: 'origin/main' },
  );
} catch (error) {
  console.error(`The sync stopped: ${describeStop(error)}`);
  process.exitCode = 1;
}
