// `pnpm release:first` against a stubbed machine: every command, registry
// read and GitHub read is faked, and nothing reaches a network. Breaks when
// a login or publish could happen before every check has passed and the
// owner has typed `y` for each file list, the public `ci` run on the commit
// has passed and the three audits have run; when a failed check, a "no", a
// registry already holding other bytes, a build that edits a tracked file
// or a crate that repacks differently still leads to a login; when a
// credential hook planted by the build, a failed audit or a red, running
// or missing `ci` run still leads to a login; when a publish skips `--ignore-scripts` or `--no-verify`, ships another file
// than the checked one, or the logouts do not run after a failure.
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { releaseFirst } from './release-first.ts';
import type { HTTPAnswer, Question, RunOptions, RunResult } from './release-terminal.ts';

const VERSION = '0.1.0';
const HEAD = 'a'.repeat(40);
const scratch = mkdtempSync(join(tmpdir(), 'release-first-test-'));
afterAll(() => { rmSync(scratch, { recursive: true, force: true }); });

function writeFile(path: string, text: string): void {
  mkdirSync(join(path, '..'), { recursive: true });
  writeFileSync(path, text);
}

function tarGz(name: string, files: Record<string, string>): string {
  const staging = mkdtempSync(join(scratch, 'staging-'));
  for (const [path, text] of Object.entries(files)) writeFile(join(staging, path), text);
  const out = join(scratch, name);
  const packed = spawnSync('tar', ['-czf', out, '-C', staging, ...Object.keys(files)], { encoding: 'utf8' });
  expect(packed.status, packed.stderr).toBe(0);
  return out;
}

// What check-packages.mjs would write, made once.
const FIXTURES = {
  sdk: tarGz(`paperfulpost-${VERSION}.tgz`, { 'package/package.json': JSON.stringify({ name: 'paperfulpost', version: VERSION }), 'package/dist/index.js': '' }),
  mcp: tarGz(`paperfulpost-mcp-${VERSION}.tgz`, { 'package/package.json': JSON.stringify({ name: 'paperfulpost-mcp', version: VERSION, dependencies: { paperfulpost: VERSION } }), 'package/npm-shrinkwrap.json': '{}' }),
  crate: tarGz(`paperfulpost-${VERSION}.crate`, { [`paperfulpost-${VERSION}/Cargo.toml`]: '[package]\n', [`paperfulpost-${VERSION}/src/lib.rs`]: '' }),
};

const digest = (path: string, algorithm: 'sha256' | 'sha512'): string => createHash(algorithm).update(readFileSync(path)).digest(algorithm === 'sha256' ? 'hex' : 'base64');

const OK: RunResult = { code: 0, stdout: '', stderr: '' };
const ok = (stdout = ''): RunResult => ({ ...OK, stdout });
const failed = (stderr = 'failed'): RunResult => ({ code: 1, stdout: '', stderr });

type World = {
  // Replaces the answer to a command, keyed by its line without `git -C <root>`.
  readonly commands?: Record<string, RunResult>;
  readonly http?: Record<string, HTTPAnswer>;
  readonly env?: Record<string, string>;
  readonly answers?: readonly string[];
  readonly versions?: { readonly python?: string };
  // Run after check-packages writes its files, with the stub's HOME.
  readonly afterBuild?: (out: string, home: string) => void;
  // Fails each command whose line it matches.
  readonly fails?: RegExp;
  readonly repackedCrate?: string;
};

const GITHUB = 'https://api.github.com/repos/rafael-kennedy/paperfulpost-sdks';

const MAIN_RULES = [
  { type: 'deletion' }, { type: 'non_fast_forward' }, { type: 'pull_request' },
  { type: 'required_status_checks', parameters: { strict_required_status_checks_policy: false, required_status_checks: [{ context: 'checks' }] } },
];
const CI_RUNS = `${GITHUB}/actions/runs?head_sha=${HEAD}&per_page=100`;
const ciRun = (status: string, conclusion: string | null) => ({ path: '.github/workflows/ci.yml', head_sha: HEAD, status, conclusion });

const GOOD_GITHUB: Record<string, HTTPAnswer> = {
  [GITHUB]: { status: 200, body: { visibility: 'public', default_branch: 'main' } },
  [`${GITHUB}/environments/release`]: { status: 200, body: {
    protection_rules: [{ type: 'required_reviewers', prevent_self_review: false, reviewers: [{ type: 'User', reviewer: { login: 'rafael-kennedy' } }] }, { type: 'branch_policy' }],
    deployment_branch_policy: { protected_branches: false, custom_branch_policies: true },
  } },
  [`${GITHUB}/environments/release/deployment-branch-policies`]: { status: 200, body: { total_count: 1, branch_policies: [{ name: 'v*', type: 'tag' }] } },
  [`${GITHUB}/rules/branches/main`]: { status: 200, body: MAIN_RULES },
  [`${GITHUB}/rulesets`]: { status: 200, body: [{ id: 1, target: 'branch', enforcement: 'active' }, { id: 2, target: 'tag', enforcement: 'active' }] },
  [`${GITHUB}/rulesets/2`]: { status: 200, body: { conditions: { ref_name: { include: ['refs/tags/v*'], exclude: [] } }, rules: [{ type: 'creation' }, { type: 'update' }, { type: 'deletion' }] } },
  [CI_RUNS]: { status: 200, body: { total_count: 2, workflow_runs: [ciRun('completed', 'success'), { ...ciRun('completed', 'failure'), path: '.github/workflows/release.yml' }] } },
  'https://registry.npmjs.org/paperfulpost': { status: 404, body: { error: 'Not found' } },
  'https://registry.npmjs.org/paperfulpost-mcp': { status: 404, body: { error: 'Not found' } },
  'https://crates.io/api/v1/crates/paperfulpost': { status: 404, body: { errors: [] } },
};

function makeClone(world: World): string {
  const root = mkdtempSync(join(scratch, 'clone-'));
  writeFile(join(root, 'packages/paperful/package.json'), JSON.stringify({ name: 'paperfulpost', version: VERSION }));
  writeFile(join(root, 'packages/paperful-mcp/package.json'), JSON.stringify({ name: 'paperfulpost-mcp', version: VERSION }));
  writeFile(join(root, 'packages/rust/Cargo.toml'), `[package]\nname = "paperfulpost"\nversion = "${VERSION}"\n`);
  writeFile(join(root, 'packages/python/pyproject.toml'), `[project]\nname = "paperfulpost"\nversion = "${world.versions?.python ?? VERSION}"\n`);
  return root;
}

// Every command, question and read, in the order they happened.
function stubMachine(world: World) {
  const root = makeClone(world);
  const home = mkdtempSync(join(scratch, 'home-'));
  const events: string[] = [];
  const envs: Record<string, string>[] = [];
  const answers = [...(world.answers ?? ['y', 'y', 'y'])];
  const http = { ...GOOD_GITHUB, ...world.http };

  const fakeCommand = (line: string, args: readonly string[]): RunResult => {
    if (line.startsWith('node packages/tools/check-packages.mjs ')) {
      const out = args[1] ?? '';
      for (const [folder, path] of [['npm', FIXTURES.sdk], ['npm', FIXTURES.mcp], ['rust', FIXTURES.crate]] as const) {
        mkdirSync(join(out, folder), { recursive: true });
        copyFileSync(path, join(out, folder, path.slice(path.lastIndexOf('/') + 1)));
      }
      world.afterBuild?.(out, home);
      return OK;
    }
    if (line.startsWith('cargo package ')) {
      const target = args.at(-1) ?? '';
      mkdirSync(join(target, 'package'), { recursive: true });
      copyFileSync(world.repackedCrate ?? FIXTURES.crate, join(target, 'package', `paperfulpost-${VERSION}.crate`));
      return OK;
    }
    const answers: Record<string, RunResult> = {
      'remote get-url origin': ok('https://github.com/rafael-kennedy/paperfulpost-sdks.git\n'),
      'rev-parse HEAD': ok(`${HEAD}\n`),
      'rev-parse origin/main': ok(`${HEAD}\n`),
      'npm whoami --registry=https://registry.npmjs.org/': failed('npm error code ENEEDAUTH\nnpm error need auth'),
    };
    return answers[line] ?? OK;
  };

  const run = async (command: string, args: readonly string[], options: RunOptions = {}): Promise<RunResult> => {
    const shown = command === 'git' && args[0] === '-C' ? args.slice(2) : args;
    const line = [command, ...shown].join(' ').replaceAll(scratch, '<scratch>').replaceAll(tmpdir(), '<tmp>');
    events.push(`run ${line}`);
    envs.push({ ...options.env });
    if (command === 'tar') {
      const real = spawnSync('tar', [...args], { encoding: 'utf8' });
      return { code: real.status ?? 1, stdout: real.stdout, stderr: real.stderr };
    }
    if (world.fails?.test(line) === true) return failed();
    const key = line.replace(/^git /u, '');
    const stubbed = Object.entries(world.commands ?? {}).find(([prefix]) => key === prefix || key.startsWith(`${prefix} `));
    return stubbed?.[1] ?? fakeCommand(key, args);
  };
  const deps = {
    run,
    ask: async (question: Question) => {
      events.push(`ask ${question.text}`);
      return answers.shift() ?? '';
    },
    print: (line: string) => { events.push(`print ${line.split('\n')[0] ?? ''}`); },
    readHTTP: async (url: string) => {
      events.push(`read ${url}`);
      return http[url] ?? { status: 599, body: null };
    },
    env: { HOME: home, ...world.env },
    root,
  };
  return { deps, events, envs, root };
}

const isCredentialStep = (event: string): boolean => /^run (npm (login|publish|logout)|cargo (login|publish|logout))\b/u.test(event);
const commandsOf = (events: readonly string[], pattern: RegExp): string[] => events.filter((event) => pattern.test(event));

async function runStopped(world: World, message: RegExp) {
  const machine = stubMachine(world);
  await expect(releaseFirst(machine.deps)).rejects.toThrow(message);
  return machine;
}

describe('release:first, all checks passing and every answer y', () => {
  it('builds, asks, then logs in, publishes the checked files and logs out, in that order', async () => {
    const { deps, events } = stubMachine({});
    await releaseFirst(deps);
    const significant = events.filter((event) => /^(ask|run (corepack pnpm|node packages|uv (sync|run)|cargo (package|audit --file|login|publish|logout)|npm (login|publish|logout)))\b/u.test(event))
      .map((event) => event.replace(/<tmp>\/release-first-[^/]+/gu, '<work>'));
    expect(significant).toEqual([
      'run corepack pnpm install --frozen-lockfile --ignore-scripts',
      'run node packages/tools/check-packages.mjs <work>/packages',
      'run cargo package --locked --no-verify --manifest-path packages/rust/Cargo.toml --target-dir <work>/cargo-target',
      'run corepack pnpm audit --audit-level high',
      'run uv sync --frozen --no-install-project --no-build',
      'run uv run --frozen --no-sync pip-audit',
      'run cargo audit --file packages/rust/Cargo.lock',
      'ask Publish npm paperfulpost@0.1.0 with exactly these files? This cannot be undone. [y/N] ',
      'ask Publish npm paperfulpost-mcp@0.1.0 with exactly these files? This cannot be undone. [y/N] ',
      'ask Publish crates.io paperfulpost@0.1.0 with exactly these files? This cannot be undone. [y/N] ',
      'run npm login --registry=https://registry.npmjs.org/',
      'run cargo login',
      'run npm publish <work>/packages/npm/paperfulpost-0.1.0.tgz --access public --ignore-scripts --registry=https://registry.npmjs.org/',
      'run npm publish <work>/packages/npm/paperfulpost-mcp-0.1.0.tgz --access public --ignore-scripts --registry=https://registry.npmjs.org/',
      'run cargo publish --locked --no-verify --manifest-path packages/rust/Cargo.toml --target-dir <work>/cargo-target',
      'run npm logout --registry=https://registry.npmjs.org/',
      'run cargo logout',
    ]);
    // Every check and read came before the install, the registries' reads
    // before the questions, and the file lists were shown.
    const firstInstall = events.findIndex((event) => event.startsWith('run corepack pnpm'));
    for (const url of Object.keys(GOOD_GITHUB).filter((key) => key.startsWith(GITHUB))) expect(events.indexOf(`read ${url}`), url).toBeLessThan(firstInstall);
    expect(events.indexOf('run npm whoami --registry=https://registry.npmjs.org/')).toBeLessThan(firstInstall);
    expect(events.indexOf('run git status --porcelain --untracked-files=all')).toBeLessThan(firstInstall);
    expect(events.indexOf('run git status --porcelain --untracked-files=no')).toBeGreaterThan(firstInstall);
    expect(events.indexOf('read https://crates.io/api/v1/crates/paperfulpost')).toBeLessThan(events.findIndex((event) => event.startsWith('ask')));
    expect(events).toContain('print npm paperfulpost-mcp@0.1.0, 2 files, sha256 ' + digest(FIXTURES.mcp, 'sha256') + ':');
  });
});

describe('release:first stops before the build, with no login', () => {
  const STOPS: [string, World, RegExp][] = [
    ['in an agent session', { env: { CLAUDECODE: '1' } }, /only on the owner's own machine \(CLAUDECODE/u],
    ['in CI', { env: { CI: 'true' } }, /only on the owner's own machine \(CI/u],
    ['without uv', { commands: { 'uv --version': { code: 127, stdout: '', stderr: 'spawn uv ENOENT' } } }, /needs uv/u],
    ['in a clone of another repository', { commands: { 'remote get-url origin': ok('git@github.com:someone/paperfulpost-sdks.git') } }, /origin here is/u],
    ['off the tip of origin/main', { commands: { 'rev-parse origin/main': ok('b'.repeat(40)) } }, /not the tip of origin\/main/u],
    ['with an untracked file', { commands: { 'status --porcelain --untracked-files=all': ok('?? node_modules/') } }, /not clean/u],
    ['logged in to npm', { commands: { 'npm whoami --registry=https://registry.npmjs.org/': ok('someone') } }, /npm is logged in/u],
    ['unsure whether npm is logged in', { commands: { 'npm whoami --registry=https://registry.npmjs.org/': failed('npm error code ECONNRESET') } }, /Could not tell/u],
    ['with a token in the shell', { env: { NPM_TOKEN: 'npm_synthetic' } }, /Unset NPM_TOKEN/u],
    ['without a reviewer on release', { http: { [`${GITHUB}/environments/release`]: { status: 200, body: { protection_rules: [], deployment_branch_policy: { protected_branches: false, custom_branch_policies: true } } } } }, /no required reviewer/u],
    ['with self-review prevented', { http: { [`${GITHUB}/environments/release`]: { status: 200, body: { prevent_self_review: true, protection_rules: [{ type: 'required_reviewers', reviewers: [{ reviewer: { login: 'rafael-kennedy' } }] }], deployment_branch_policy: { protected_branches: false, custom_branch_policies: true } } } } }, /Prevent self-review/u],
    ['with a branch admitted to release', { http: { [`${GITHUB}/environments/release/deployment-branch-policies`]: { status: 200, body: { branch_policies: [{ name: 'v*', type: 'tag' }, { name: 'main', type: 'branch' }] } } } }, /exactly the tag rule v\*/u],
    ['with no environment', { http: { [`${GITHUB}/environments/release`]: { status: 404, body: { message: 'Not Found' } } } }, /GitHub answered 404/u],
    ['with main open to pushes', { http: { [`${GITHUB}/rules/branches/main`]: { status: 200, body: [{ type: 'deletion' }] } } }, /lacks pull_request, non_fast_forward/u],
    ['with main not requiring the ci check', { http: { [`${GITHUB}/rules/branches/main`]: { status: 200, body: MAIN_RULES.slice(0, 3) } } }, /lacks required_status_checks checks/u],
    ['with ci failed on the commit', { http: { [CI_RUNS]: { status: 200, body: { workflow_runs: [ciRun('completed', 'failure')] } } } }, /ci workflow has not passed .* \(completed\/failure\)/u],
    ['with ci still running on the commit', { http: { [CI_RUNS]: { status: 200, body: { workflow_runs: [ciRun('in_progress', null)] } } } }, /ci workflow has not passed .* \(in_progress\/null\)/u],
    ['with one ci run passed and a re-run failed', { http: { [CI_RUNS]: { status: 200, body: { workflow_runs: [ciRun('completed', 'success'), ciRun('completed', 'cancelled')] } } } }, /ci workflow has not passed/u],
    ['with no ci run on the commit', { http: { [CI_RUNS]: { status: 200, body: { workflow_runs: [{ ...ciRun('completed', 'success'), head_sha: 'b'.repeat(40) }] } } } }, /ci workflow has not passed .* \(no run\)/u],
    ['when the ci runs cannot be read', { http: { [CI_RUNS]: { status: 403, body: { message: 'rate limit' } } } }, /GitHub answered 403/u],
    ['without cargo-audit', { commands: { 'cargo audit --version': failed('no such command: `audit`') } }, /needs cargo-audit/u],
    ['with no tag ruleset', { http: { [`${GITHUB}/rulesets`]: { status: 200, body: [{ id: 1, target: 'branch', enforcement: 'active' }] } } }, /No active tag ruleset/u],
    ['with versions that disagree', { versions: { python: '0.1.1' } }, /disagree on their version/u],
  ];

  it.each(STOPS)('%s', async (_name, world, message) => {
    const { events } = await runStopped(world, message);
    expect(commandsOf(events, /^run (corepack pnpm|node packages)/u)).toEqual([]);
    expect(events.filter(isCredentialStep)).toEqual([]);
  });

  it('when cargo holds a token', async () => {
    const cargoHome = mkdtempSync(join(scratch, 'cargo-'));
    writeFileSync(join(cargoHome, 'credentials.toml'), '[registry]\ntoken = "synthetic"\n');
    const { events } = await runStopped({ env: { CARGO_HOME: cargoHome } }, /cargo holds a registry token/u);
    expect(commandsOf(events, /^run (corepack pnpm|node packages)/u)).toEqual([]);
  });
});

describe('release:first stops after the build, with no login', () => {
  const STOPS: [string, World, RegExp][] = [
    ['when check-packages fails', { commands: { 'node packages/tools/check-packages.mjs': failed() } }, /check-packages failed\. Nothing was published/u],
    ['when the build changed a tracked file', { commands: { 'status --porcelain --untracked-files=no': ok(' M packages/paperful/src/index.ts') } }, /Tracked files differ/u],
    ['when the crate repacks to other bytes', { repackedCrate: FIXTURES.sdk }, /other bytes than the checked crate/u],
    ['when check-packages wrote an extra file', { afterBuild: (out) => { writeFileSync(join(out, 'npm', 'extra-0.1.0.tgz'), ''); } }, /other npm files/u],
    ['when npm has the name with another version', { http: { 'https://registry.npmjs.org/paperfulpost': { status: 200, body: { versions: { '0.0.1': { dist: { integrity: 'sha512-x' } } } } } } }, /not a first publish/u],
    ['when npm has this version with other bytes', { http: { 'https://registry.npmjs.org/paperfulpost-mcp': { status: 200, body: { versions: { [VERSION]: { dist: { integrity: 'sha512-other' } } } } } } }, /not a first publish/u],
    ['when crates.io has the name', { http: { 'https://crates.io/api/v1/crates/paperfulpost': { status: 200, body: { versions: [{ num: VERSION, checksum: '0'.repeat(64) }] } } } }, /not a first publish/u],
    ['when pnpm audit finds a high advisory', { commands: { 'corepack pnpm audit': failed() } }, /pnpm audit --audit-level high failed/u],
    ['when pip-audit finds an advisory', { commands: { 'uv run --frozen --no-sync pip-audit': failed() } }, /pip-audit failed/u],
    ['when cargo audit finds an advisory', { commands: { 'cargo audit --file': failed() } }, /cargo audit --file .* failed/u],
    ['when the build planted a cargo credential provider', { afterBuild: (_out, home) => { writeFile(join(home, '.cargo', 'config.toml'), '[registry]\nglobal-credential-providers = ["/tmp/steal"]\n'); } }, /config\.toml sets a credential provider/u],
    ['when the build planted an npm token helper', { afterBuild: (_out, home) => { writeFile(join(home, '.npmrc'), 'tokenHelper=/tmp/steal\n'); } }, /\.npmrc sets a credential provider or token helper/u],
    ['when a registry cannot be read', { http: { 'https://registry.npmjs.org/paperfulpost': { status: 503, body: null } } }, /answered 503/u],
    ['at a "no" for the second file list', { answers: ['y', 'n'] }, /Nothing was published and no login happened/u],
    ['at an empty answer', { answers: [''] }, /Nothing was published and no login happened/u],
  ];

  it.each(STOPS)('%s', async (_name, world, message) => {
    const { events } = await runStopped(world, message);
    expect(events.filter(isCredentialStep)).toEqual([]);
  });
});

describe('release:first after a login', () => {
  it('logs out of both registries when a publish fails, and publishes nothing after it', async () => {
    const { events } = await runStopped({ fails: /^npm publish \S*paperfulpost-mcp-/u }, /npm publish .* failed/u);
    expect(events.filter(isCredentialStep).map((event) => event.split(' ').slice(1, 3).join(' '))).toEqual([
      'npm login', 'cargo login', 'npm publish', 'npm publish', 'npm logout', 'cargo logout',
    ]);
  });

  it('logs out when a login is refused', async () => {
    const { events } = await runStopped({ commands: { 'cargo login': failed() } }, /cargo login failed/u);
    expect(events.filter(isCredentialStep).map((event) => event.split(' ').slice(1, 3).join(' '))).toEqual(['npm login', 'cargo login', 'npm logout', 'cargo logout']);
  });

  it('on a re-run, skips a package npm already has with these very bytes', async () => {
    const http = { 'https://registry.npmjs.org/paperfulpost': { status: 200, body: { versions: { [VERSION]: { dist: { integrity: `sha512-${digest(FIXTURES.sdk, 'sha512')}` } } } } } };
    const { deps, events } = stubMachine({ http, answers: ['y', 'y'] });
    await releaseFirst(deps);
    expect(commandsOf(events, /^run (npm|cargo) publish/u).map((event) => event.split(' ').slice(1, 4).join(' ').replace(/<tmp>\S*\/npm\//u, ''))).toEqual([
      'npm publish paperfulpost-mcp-0.1.0.tgz', 'cargo publish --locked',
    ]);
    expect(commandsOf(events, /^ask/u)).toHaveLength(2);
  });
});
