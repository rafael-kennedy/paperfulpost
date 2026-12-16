// pnpm dev: wrangler dev runs plan A's Workers (api, vault and pdf) in one local
// workerd session on port 8787; a second wrangler dev runs the local-only
// intake-dev Worker (unit 5p) on 8788; Vite serves the signer page on 5173
// and proxies /v1 and /signer. Ctrl-C stops all three. The workers/ configs
// arrive with units 1 to 5p; until then this script has nothing to start.
import { existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { spawn } from 'node:child_process';

// The API Worker's assets binding needs its directory to exist; Vite serves
// the real SPA in development.
if (!existsSync('dist')) {
  mkdirSync('dist');
  writeFileSync('dist/index.html', '<!doctype html><p>Run the signer page through Vite on http://localhost:5173</p>\n');
}

const workers = ['api', 'vault', 'pdf'].flatMap((name) => ['-c', `workers/${name}/wrangler.jsonc`]);
// No telemetry from local development.
const env = { ...process.env, WRANGLER_SEND_METRICS: 'false' };
// intake-dev arrives with unit 5p; until then its wrangler dev would exit
// at once and stop the others with it.
const hasIntakeDev = existsSync('workers/intake-dev/wrangler.jsonc');
const children = [
  spawn('pnpm', ['exec', 'wrangler', 'dev', ...workers, '--show-interactive-dev-session=false', '--inspector-port', '9229'], { stdio: 'inherit', env }),
  ...(hasIntakeDev
    ? [spawn('pnpm', ['exec', 'wrangler', 'dev', '-c', 'workers/intake-dev/wrangler.jsonc', '--show-interactive-dev-session=false', '--inspector-port', '9230'],
      { stdio: 'inherit', env })]
    : []),
  spawn('pnpm', ['exec', 'vite'], { stdio: 'inherit', env }),
];
const stopAll = () => {
  for (const child of children) child.kill('SIGINT');
};
process.on('SIGINT', stopAll);
process.on('SIGTERM', stopAll);
for (const child of children) {
  child.on('exit', (code) => {
    stopAll();
    process.exitCode = code ?? 0;
  });
}
