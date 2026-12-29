// pnpm production:secrets: puts every production secret still missing, on
// the owner's machine, with his wrangler login. Safe to run again: it
// decides per name across all Workers and never overwrites a value
// (scripts/production-secrets.ts). Never run in an agent session.
import { putProductionSecrets } from './production-secrets.ts';
import { askOnTerminal, describeStop, refuseOutsideOwnerMachine, runCommand } from './production-terminal.ts';

refuseOutsideOwnerMachine('pnpm production:secrets');
try {
  await putProductionSecrets({
    run: runCommand,
    ask: askOnTerminal,
    print: (line) => { console.log(line); },
    repoRoot: new URL('../', import.meta.url),
  });
} catch (error) {
  console.error(`Secrets stopped: ${describeStop(error)}`);
  process.exitCode = 1;
}
