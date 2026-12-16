// pnpm dev: builds the signer page into dist/, then wrangler dev runs plan
// A's Workers (api, vault and pdf) in one local workerd session on port
// 8787 (the app origin, which serves the built page); a second wrangler dev
// runs the files Worker on 8789 (the files origin), sharing the first one's
// local R2 state; a third runs the local-only intake-dev Worker (unit 5p)
// on 8788 once it exists. Vite serves the stand-in embedder
// (e2e/embed-example.html) on 5173. Ctrl-C stops them all. Run pnpm build
// again, or restart, after changing the signer page.
import { existsSync } from 'node:fs';
import { spawn, spawnSync } from 'node:child_process';

// No telemetry from local development.
const env = { ...process.env, WRANGLER_SEND_METRICS: 'false' };
const build = spawnSync('pnpm', ['exec', 'vite', 'build', '--logLevel', 'warn'], { stdio: 'inherit', env });
if (build.status !== 0) process.exit(build.status ?? 1);

const workers = ['api', 'vault', 'pdf'].flatMap((name) => ['-c', `workers/${name}/wrangler.jsonc`]);
const sharedState = ['--persist-to', 'workers/api/.wrangler/state'];
const quiet = ['--show-interactive-dev-session=false'];
// intake-dev arrives with unit 5p; until then its wrangler dev would exit
// at once and stop the others with it.
const hasIntakeDev = existsSync('workers/intake-dev/wrangler.jsonc');
const children = [
  spawn('pnpm', ['exec', 'wrangler', 'dev', ...workers, ...sharedState, ...quiet, '--inspector-port', '9229'], { stdio: 'inherit', env }),
  spawn('pnpm', ['exec', 'wrangler', 'dev', '-c', 'workers/files/wrangler.jsonc', ...sharedState, ...quiet, '--inspector-port', '9231'], { stdio: 'inherit', env }),
  ...(hasIntakeDev
    ? [spawn('pnpm', ['exec', 'wrangler', 'dev', '-c', 'workers/intake-dev/wrangler.jsonc', ...quiet, '--inspector-port', '9230'],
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
