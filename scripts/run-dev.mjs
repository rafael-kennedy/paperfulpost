// pnpm dev: builds the signer page into dist/, the staff console and
// intake pages into dist-staff/ and the auth pages, then wrangler dev runs
// the API Workers (api, auth, vault and pdf) in one local workerd session
// on port 8787 (the app origin, which serves the built page); a second
// wrangler dev runs the files Worker on 8789 (the files origin), sharing
// the first one's local R2 state; the staff Worker (the console and the
// intake, signed in as the seeded staff member) runs on 8792 in its own
// session with its own vault and pdf copies, sharing the same state.
// Vite serves the stand-in embedder (e2e/embed-example.html) on 5173.
// Ctrl-C stops them all. Restart after changing either page.
//
// Webhooks: the local receiver (scripts/webhook-receiver.ts)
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
// entry for pfp-vault could be stale or late on a cold start. The sessions
// start in order, each once the one before answers, and Vite starts last: the
// Playwright wait is on Vite, so tests begin only once every origin answers.
//
// pnpm manual (--manual) runs the same stack with its local R2 and KV
// state in .wrangler/manual/ instead, and on
// its own database, paperfulpost_manual, set up and seeded fresh at each
// start, so a scan of a real signature and its
// signer's details never sit in the state agents use; pnpm manual:wipe
// deletes both.
import { spawn, spawnSync } from 'node:child_process';
import { clearInterval, setInterval } from 'node:timers';
import manualDatabase from './manual-database.cjs';

const manual = process.argv.includes('--manual');
// No telemetry from local development. A manual run points every
// Hyperdrive binding at its own database.
const env = {
  ...process.env, WRANGLER_SEND_METRICS: 'false',
  ...(manual ? { PFP_MANUAL: '1', ...manualDatabase.listManualConnectionOverrides('workers') } : {}),
};
if (manual) {
  for (const script of ['setup:local', 'db:seed']) {
    const run = spawnSync('pnpm', ['-s', script], { stdio: 'inherit', env });
    if (run.status !== 0) process.exit(run.status ?? 1);
  }
}
for (const config of ['vite.config.ts', 'vite.staff.config.ts', 'vite.renderer.config.ts', 'vite.auth.config.ts']) {
  const build = spawnSync('pnpm', ['exec', 'vite', 'build', '-c', config, '--logLevel', 'warn'], { stdio: 'inherit', env });
  if (build.status !== 0) process.exit(build.status ?? 1);
}

const configs = (names) => names.flatMap((name) => ['-c', `workers/${name}/wrangler.jsonc`]);
const sharedState = ['--persist-to', manual ? '.wrangler/manual' : 'workers/api/.wrangler/state'];
const quiet = ['--show-interactive-dev-session=false'];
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
  // The first failure decides the exit code: the sessions stopped after
  // it exit cleanly and must not overwrite it.
  child.on('exit', (code) => {
    if (!stopping && code !== 0) process.exitCode = code ?? 1;
    stopAll();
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
    process.exitCode = 1;
    stopAll();
  }
}

const wrangler = (names, ports) => ['exec', 'wrangler', 'dev', ...configs(names), ...sharedState, ...quiet, ...ports];
// The sessions, in start order: each starts once the one before answers.
const SESSIONS = [
  { args: wrangler(['api', 'auth', 'vault', 'pdf'], ['--inspector-port', '9229']), ready: 'http://localhost:8787/' },
  { args: wrangler(['files', 'vault'], ['--inspector-port', '9231']), ready: 'http://localhost:8789/' },
  { args: ['-s', 'webhooks:receive'], ready: 'http://localhost:8790/received' },
  { args: wrangler(['webhooks', 'vault'], ['--port', '8791', '--inspector-port', '9232']), ready: 'http://localhost:8791/', cron: true },
  { args: wrangler(['staff', 'vault', 'pdf'], ['--inspector-port', '9230']), ready: 'http://localhost:8792/' },
  { args: ['exec', 'vite'], ready: null },
];

// The every-minute cron, by hand; a failed tick is logged and the next
// one runs anyway.
function startCron() {
  cron = setInterval(() => {
    fetch('http://localhost:8791/cdn-cgi/local/scheduled?cron=*+*+*+*+*').catch((error) => console.error(`run-dev: sweeper tick failed: ${String(error)}`));
  }, 60_000);
}

// Once stopping is set (a session exited, Ctrl-C, or a wait timed out),
// nothing new is spawned, so stopAll has already signalled every child
// that will ever run.
for (const session of SESSIONS) {
  if (stopping) break;
  start(spawn('pnpm', session.args, { stdio: 'inherit', env }));
  if (session.ready !== null) await waitFor(session.ready);
  if (session.cron === true && !stopping) startCron();
}
