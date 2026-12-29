// Node-only. The production deploy, run only from the owner's machine:
// refuse unless on a clean main that passed CI, refuse pending
// placeholders, build, check Access and Logpush, take a restore point and
// migrate, deploy the Workers in deploy order, then run the smoke test and
// remove the restore point once it passes. The marketing site deploys only
// when its production build passes, which needs all its copy approved; until
// then it is skipped and the app deploys without it.
import { existsSync } from 'node:fs';
import { readFile, writeFile } from 'node:fs/promises';
import { z } from 'zod';
import type { SQLRunner } from '@/database/apply-database';
import { reportStaffAccess } from './production-access.ts';
import type { CloudflareAPI, NeonAPI } from './production-apis.ts';
import { listPendingValues, readDeployOrder, readWorkerConfigs, type WorkerConfig } from './production-config.ts';
import { createSnapshotBranch, deleteExpiredSnapshots, migrateProductionDatabase, type Printer } from './production-database.ts';
import { stopScript, type CommandRunner } from './production-terminal.ts';

export type DeployDeps = {
  // Captured commands (git, gh).
  readonly run: CommandRunner;
  // Commands whose output the owner watches (build, deploy, smoke); the
  // exit code only.
  readonly runStep: (command: string, args: readonly string[]) => Promise<number>;
  readonly cloudflare: CloudflareAPI;
  readonly neon: NeonAPI;
  readonly openDatabase: () => Promise<{ readonly runner: SQLRunner; readonly close: () => Promise<void> }>;
  readonly repoRoot: URL;
  readonly now: () => Date;
  readonly sleep: (ms: number) => Promise<void>;
  // Whether PFP_SMOKE_TEST_KEY is in the shell. The first deploy has no
  // smoke account yet.
  readonly hasSmokeTestKey: boolean;
  readonly print: Printer;
};

const MAIN_BRANCH = 'main';
const CI_WORKFLOW = 'ci.yml';
const LOGPUSH_CHECK = 'scripts/check-logpush.ts';
const SMOKE_TEST = 'e2e/production-smoke.e2e.ts';
const SITE_LAUNCH = 'src/site/site-launch.json';
const siteLaunchSchema = z.object({ effectiveDate: z.string().nullable() });

async function readOutput(deps: DeployDeps, command: string, args: readonly string[]): Promise<string> {
  const answer = await deps.run(command, args, { cwd: deps.repoRoot.pathname });
  if (answer.code !== 0) return stopScript(`${command} ${args.join(' ')} failed.\n${answer.stderr.trim()}`);
  return answer.stdout.trim();
}

const ciRunsSchema = z.array(z.object({ status: z.string(), conclusion: z.string() }));

// The commit on the owner's disk is the one on origin's main, has nothing
// uncommitted beside it, and passed the ci workflow on GitHub.
export async function checkSourceIsCleanMain(deps: DeployDeps): Promise<string> {
  const branch = await readOutput(deps, 'git', ['rev-parse', '--abbrev-ref', 'HEAD']);
  if (branch !== MAIN_BRANCH) stopScript(`Deploys run from ${MAIN_BRANCH}; this checkout is on ${branch}.`);
  if (await readOutput(deps, 'git', ['status', '--porcelain']) !== '') stopScript('The checkout has uncommitted or untracked files; deploy from a clean main.');
  await readOutput(deps, 'git', ['fetch', 'origin', MAIN_BRANCH]);
  const commit = await readOutput(deps, 'git', ['rev-parse', 'HEAD']);
  if (await readOutput(deps, 'git', ['rev-parse', `origin/${MAIN_BRANCH}`]) !== commit) stopScript(`This main is not origin/${MAIN_BRANCH}; pull or push first.`);
  const runs = ciRunsSchema.parse(JSON.parse(await readOutput(deps, 'gh', ['run', 'list', '--workflow', CI_WORKFLOW, '--commit', commit, '--json', 'status,conclusion'])));
  if (!runs.some((ciRun) => ciRun.status === 'completed' && ciRun.conclusion === 'success')) {
    stopScript(`Commit ${commit.slice(0, 7)} has no passed ci run on GitHub yet; wait for it.`);
  }
  return commit;
}

// The Workers to deploy, in deploy order. A Worker whose code is not
// written yet (no main) is skipped, unless a deployed Worker binds it.
export function planWorkers(configs: readonly WorkerConfig[], deployOrder: readonly string[], print: Printer): WorkerConfig[] {
  const ordered = deployOrder.map((folder) => configs.find((config) => config.folder === folder) ?? stopScript(`deploy-order.json names ${folder}, which has no wrangler.jsonc.`));
  const skipped = ordered.filter((config) => config.main === null);
  for (const config of skipped) print(`Skipping ${config.name}: its code is not written yet (no main).`);
  const deployed = ordered.filter((config) => config.main !== null);
  for (const config of deployed) {
    const bound = config.production?.services.find((service) => skipped.some((skip) => skip.name === service.service));
    if (bound !== undefined) stopScript(`${config.name} binds ${bound.service}, which is skipped; it cannot deploy without it.`);
  }
  const pending = listPendingValues(deployed);
  if (pending.length > 0) {
    stopScript(`Pending values remain; run pnpm production:provision and commit its IDs first:\n${pending.map((entry) => `  ${entry.folder}: ${entry.name}`).join('\n')}`);
  }
  return deployed;
}

async function runRequiredStep(deps: DeployDeps, label: string, command: readonly [string, ...string[]]): Promise<void> {
  deps.print(`\n== ${label}`);
  const [program, ...args] = command;
  if (await deps.runStep(program, args) !== 0) stopScript(`${label} failed; nothing after it ran.`);
}

async function runPreflightChecks(deps: DeployDeps, workers: readonly WorkerConfig[]): Promise<void> {
  if (existsSync(new URL(LOGPUSH_CHECK, deps.repoRoot))) {
    await runRequiredStep(deps, 'Logpush check', ['node', '--import', './scripts/register-alias.mjs', LOGPUSH_CHECK]);
  } else {
    deps.print(`No ${LOGPUSH_CHECK} yet; the Logpush check is skipped.`);
  }
  if (!workers.some((config) => config.folder === 'staff')) return;
  if (!await reportStaffAccess(deps.cloudflare, workers, deps.print)) stopScript('The Access check failed; nothing was migrated or deployed.');
}

const SITE_FOLDER = 'site';

// The site's production build refuses unapproved copy. A refusal skips the
// site rather than stopping the app's deploy.
async function buildSite(deps: DeployDeps, workers: readonly WorkerConfig[]): Promise<WorkerConfig[]> {
  if (!workers.some((config) => config.folder === SITE_FOLDER)) return [...workers];
  deps.print('\n== Site build');
  if (await deps.runStep('pnpm', ['site:build', '--production']) === 0) return [...workers];
  deps.print('Skipping pfp-site: its production build refused (copy awaiting approval, or a build error above). The rest deploys.');
  return workers.filter((config) => config.folder !== SITE_FOLDER);
}

// The legal pages' effective date is the day the site first went live. The
// first site build printed today, in the owner's time zone; keep it for every later build.
async function recordSiteLaunch(deps: DeployDeps): Promise<void> {
  const file = new URL(SITE_LAUNCH, deps.repoRoot);
  const launch = siteLaunchSchema.parse(JSON.parse(await readFile(file, 'utf8')));
  if (launch.effectiveDate !== null) return;
  await writeFile(file, `${JSON.stringify({ effectiveDate: deps.now().toLocaleDateString('en-CA') }, null, 2)}\n`);
  deps.print(`The site is live for the first time. ${SITE_LAUNCH} now holds today as the legal pages' effective date: have an agent commit it before the next deploy.`);
}

async function migrate(deps: DeployDeps): Promise<void> {
  const database = await deps.openDatabase();
  try {
    await migrateProductionDatabase(database.runner, deps.print);
  } finally {
    await database.close();
  }
}

export async function deployProduction(deps: DeployDeps): Promise<void> {
  const commit = await checkSourceIsCleanMain(deps);
  const workersRoot = new URL('workers/', deps.repoRoot);
  const planned = planWorkers(await readWorkerConfigs(workersRoot), await readDeployOrder(new URL('scripts/', deps.repoRoot)), deps.print);
  await deleteExpiredSnapshots(deps, deps.print);
  await runRequiredStep(deps, 'Build', ['pnpm', 'build']);
  await runRequiredStep(deps, 'Docs build', ['pnpm', 'docs:build']);
  const workers = await buildSite(deps, planned);
  await runPreflightChecks(deps, workers);
  const snapshot = await createSnapshotBranch(deps, commit);
  deps.print(`Restore point: Neon branch ${snapshot.name}.`);
  await migrate(deps);
  for (const config of workers) {
    await runRequiredStep(deps, `Deploy ${config.name}`, ['pnpm', 'exec', 'wrangler', 'deploy', '--env', 'production', '--config', `workers/${config.folder}/wrangler.jsonc`]);
    if (config.folder === SITE_FOLDER) await recordSiteLaunch(deps);
  }
  if (!existsSync(new URL(SMOKE_TEST, deps.repoRoot))) {
    deps.print(`Deployed ${commit.slice(0, 7)}. No smoke test yet, so ${snapshot.name} stays until Neon removes it in 7 days.`);
    return;
  }
  if (!deps.hasSmokeTestKey) {
    deps.print(`Deployed ${commit.slice(0, 7)}. PFP_SMOKE_TEST_KEY is not set, so the smoke test did NOT run (docs/runbooks/first-deploy.md, R10). ${snapshot.name} stays until Neon removes it in 7 days.`);
    return;
  }
  deps.print('\n== Smoke test');
  if (await deps.runStep('pnpm', ['exec', 'playwright', 'test', SMOKE_TEST, '--trace', 'off']) !== 0) {
    stopScript(`The smoke test failed on ${commit.slice(0, 7)}. Restore point ${snapshot.name} is kept (docs/runbooks/first-deploy.md, Rollback).`);
  }
  await deps.neon.deleteBranch(snapshot.id);
  deps.print(`Deployed ${commit.slice(0, 7)}; the smoke test passed and ${snapshot.name} is deleted.`);
}
