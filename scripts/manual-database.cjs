// The manual path's own database (plan 0002, unit 5p, R4-7; verify-20,
// V20-10). pnpm manual runs the stack against paperfulpost_manual, not
// the paperfulpost database agents use, so the requests of a manual run
// (a real signer's sealed name, address and metadata) never sit beside
// theirs, and pnpm manual:wipe drops the whole database. CommonJS, so
// run-dev.mjs, the TypeScript scripts and a test can all load it.
const fs = require('node:fs');
const path = require('node:path');

const MANUAL_DATABASE_NAME = 'paperfulpost_manual';

// Wrangler's per-binding override of a Hyperdrive binding's
// localConnectionString, for every binding of every Worker config: the
// same login, the manual database.
function listManualConnectionOverrides(workersRoot) {
  const overrides = {};
  for (const entry of fs.readdirSync(workersRoot, { withFileTypes: true })) {
    const configPath = path.join(workersRoot, entry.name, 'wrangler.jsonc');
    if (!entry.isDirectory() || !fs.existsSync(configPath)) continue;
    const text = fs.readFileSync(configPath, 'utf8');
    const config = JSON.parse(text.split('\n').filter((line) => !line.trim().startsWith('//')).join('\n'));
    for (const binding of config.hyperdrive ?? []) {
      const url = new URL(binding.localConnectionString);
      url.pathname = `/${MANUAL_DATABASE_NAME}`;
      overrides[`CLOUDFLARE_HYPERDRIVE_LOCAL_CONNECTION_STRING_${binding.binding}`] = url.toString();
    }
  }
  return overrides;
}

// Drops the manual database and everything in it; the connections of a
// stack still running are ended with it.
async function dropManualDatabase(client) {
  await client.query(`drop database if exists ${MANUAL_DATABASE_NAME} with (force)`);
}

module.exports = { MANUAL_DATABASE_NAME, listManualConnectionOverrides, dropManualDatabase };
