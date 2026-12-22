// pnpm release:mcp-listing [--init]: lists a released MCP server in the MCP
// registry (R7 in README.md), or with --init makes the signing key (R3). The
// order and its checks are in release-mcp-listing.ts.
import { resolveTxt } from 'node:dns/promises';
import { fileURLToPath } from 'node:url';
import { releaseMCPListing } from './release-mcp-listing.ts';
import { askOnTerminal, readHTTP, runCommand, stopOnInterrupt } from './release-terminal.ts';

const guarded = stopOnInterrupt({ run: runCommand, readHTTP });
try {
  await releaseMCPListing({
    ...guarded, ask: askOnTerminal, print: (line) => { console.log(line); }, resolveTXT: resolveTxt, env: process.env,
    root: fileURLToPath(new URL('../', import.meta.url)),
  }, process.argv.slice(2));
} catch (error) {
  console.error(`release:mcp-listing stopped: ${error instanceof Error ? error.message : String(error)}`);
  process.exitCode = 1;
}
