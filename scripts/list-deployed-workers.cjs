// The deployable Worker entries for dependency-cruiser's
// dev-intake-never-deployed rule:
// the main of every workers/*/wrangler.jsonc except the dev intake's, read
// from the configs, so a new Worker is covered once its config has a main.
// CommonJS, as .dependency-cruiser.cjs requires it.
const fs = require('node:fs');
const path = require('node:path');

const DEV_INTAKE_CONFIG = 'intake-dev';

function escapeRegExp(text) {
  return text.replace(/[.*+?^${}()|[\]\\]/gu, '\\$&');
}

// A pattern matching each entry module, as a path relative to repoRoot.
function listDeployedWorkerPattern(workersRoot, repoRoot) {
  const entries = fs.readdirSync(workersRoot, { withFileTypes: true })
    .filter((entry) => entry.isDirectory() && entry.name !== DEV_INTAKE_CONFIG && fs.existsSync(path.join(workersRoot, entry.name, 'wrangler.jsonc')))
    .flatMap((entry) => {
      const text = fs.readFileSync(path.join(workersRoot, entry.name, 'wrangler.jsonc'), 'utf8');
      const config = JSON.parse(text.split('\n').filter((line) => !line.trim().startsWith('//')).join('\n'));
      // A Worker not built yet has only its production block.
      if (config.main === undefined) return [];
      return [path.relative(repoRoot, path.join(workersRoot, entry.name, config.main)).split(path.sep).join('/')];
    });
  return `^(${entries.map(escapeRegExp).join('|')})$`;
}

module.exports = { listDeployedWorkerPattern };
