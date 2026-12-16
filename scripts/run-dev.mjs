// pnpm dev: builds the signer page into dist/, then wrangler dev runs plan
// A's Workers (api, vault and pdf) in one local workerd session on port
// 8787 (the app origin, which serves the built page); a second wrangler dev
// runs the files Worker on 8789 (the files origin), sharing the first one's
// local R2 state; a third runs the local-only intake-dev Worker (unit 5p)
// on 8788 once it exists. Vite serves the stand-in embedder
// (e2e/embed-example.html) on 5173. Ctrl-C stops them all. Run pnpm build
// again, or restart, after changing the signer page.
//
// Webhooks (unit 4): the local receiver (scripts/webhook-receiver.ts)
// listens on 8790, and a fourth wrangler dev runs the webhooks Worker on
// 8791 with its own vault copy, consuming the pfp-webhooks queue the API
// sends to (wrangler's dev registry connects the two sessions' queue) and
// sharing the KV state. Cron triggers do not fire in wrangler dev, so this
// script runs the sweeper every minute through the session's
// /cdn-cgi/local/scheduled, as the production cron would.
//
// The files session runs its own copy of the vault Worker (stateless: its
// keys come from workers/vault/.dev.vars), so its VAULT binding resolves
// inside its own session and never through wrangler's dev registry, whose
// entry for pfp-vault could be stale or late on a cold start (verify-13,
// V13-6). The sessions start in order, each once the one before answers,
// and Vite starts last: the Playwright wait is on Vite, so tests begin only
// once every origin answers.
import { existsSync } from 'node:fs';
import { spawn, spawnSync } from 'node:child_process';
import { clearInterval, setInterval } from 'node:timers';

// No telemetry from local development.
const env = { ...process.env, WRANGLER_SEND_METRICS: 'false' };
const build = spawnSync('pnpm', ['exec', 'vite', 'build', '--logLevel', 'warn'], { stdio: 'inherit', env });
if (build.status !== 0) process.exit(build.status ?? 1);

const configs = (names) => names.flatMap((name) => ['-c', `workers/${name}/wrangler.jsonc`]);
const sharedState = ['--persist-to', 'workers/api/.wrangler/state'];
const quiet = ['--show-interactive-dev-session=false'];
// intake-dev arrives with unit 5p; until then its wrangler dev would exit
// at once and stop the others with it.
const hasIntakeDev = existsSync('workers/intake-dev/wrangler.jsonc');
const children = [];
let stopping = false;
let cron;
const stopAll = () => {
  stopping = true;
  clearInterval(cron);
  for (const child of children) child.kill('SIGINT');
};
process.on('SIGINT', stopAll);
process.on('SIGTERM', stopAll);

function start(child) {
  children.push(child);
  child.on('exit', (code) => {
    stopAll();
    process.exitCode = code ?? 0;
  });
}

// Resolves once the origin answers anything over HTTP.
async function waitFor(origin) {
  const deadline = Date.now() + 120_000;
  while (!stopping && Date.now() < deadline) {
    try {
      await fetch(origin);
      return;
    } catch {
      await new Promise((resolve) => setTimeout(resolve, 250));
    }
  }
  if (!stopping) {
    console.error(`run-dev: ${origin} did not answer within 2 minutes.`);
    stopAll();
  }
}

// Every session start is guarded: once stopping is set (a session exited,
// Ctrl-C, or a wait timed out), nothing new is spawned, so stopAll has
// already signalled every child that will ever run (verify-14, V14-2).
if (!stopping) start(spawn('pnpm', ['exec', 'wrangler', 'dev', ...configs(['api', 'vault', 'pdf']), ...sharedState, ...quiet, '--inspector-port', '9229'], { stdio: 'inherit', env }));
if (!stopping) await waitFor('http://localhost:8787/');
if (!stopping) start(spawn('pnpm', ['exec', 'wrangler', 'dev', ...configs(['files', 'vault']), ...sharedState, ...quiet, '--inspector-port', '9231'], { stdio: 'inherit', env }));
if (!stopping) await waitFor('http://localhost:8789/');
if (!stopping) start(spawn('pnpm', ['-s', 'webhooks:receive'], { stdio: 'inherit', env }));
if (!stopping) await waitFor('http://localhost:8790/received');
if (!stopping) start(spawn('pnpm', ['exec', 'wrangler', 'dev', ...configs(['webhooks', 'vault']), ...sharedState, ...quiet, '--port', '8791', '--inspector-port', '9232'], { stdio: 'inherit', env }));
if (!stopping) await waitFor('http://localhost:8791/');
// The every-minute cron, by hand; a failed tick is logged and the next
// one runs anyway.
if (!stopping) cron = setInterval(() => {
  fetch('http://localhost:8791/cdn-cgi/local/scheduled?cron=*+*+*+*+*').catch((error) => console.error(`run-dev: sweeper tick failed: ${String(error)}`));
}, 60_000);
if (hasIntakeDev && !stopping) {
  start(spawn('pnpm', ['exec', 'wrangler', 'dev', '-c', 'workers/intake-dev/wrangler.jsonc', ...quiet, '--inspector-port', '9230'], { stdio: 'inherit', env }));
  await waitFor('http://localhost:8788/');
}
if (!stopping) start(spawn('pnpm', ['exec', 'vite'], { stdio: 'inherit', env }));
