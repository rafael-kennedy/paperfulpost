// pnpm release:first: the first npm and crates.io publish, by hand, from a
// fresh clone of this repository at the tip of `main` (R4 in README.md).
// The order and its checks are in release-first.ts.
import { fileURLToPath } from 'node:url';
import { releaseFirst } from './release-first.ts';
import { askOnTerminal, readHTTP, runCommand, stopOnInterrupt } from './release-terminal.ts';

const guarded = stopOnInterrupt({ run: runCommand, readHTTP });
try {
  await releaseFirst({
    ...guarded, ask: askOnTerminal, print: (line) => { console.log(line); }, env: process.env,
    root: fileURLToPath(new URL('../', import.meta.url)),
  });
} catch (error) {
  console.error(`release:first stopped: ${error instanceof Error ? error.message : String(error)}`);
  process.exitCode = 1;
}
