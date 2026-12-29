// `pnpm sdks:sync` on this repository's real HEAD, pushing to a local bare
// repository in place of the public one. Breaks when the sync would send a
// file that is not tracked at the commit or not in the allowlist (a
// gitignored, `.env*`, `tmp/` or codegen path, or the working tree's build
// output), when a public lockfile resolves a package to another version than
// this repository's, when it pushes anything but `refs/heads/sync/<commit>`
// (`main`, a tag, every branch), runs `git tag` or `gh`, puts the token in an
// argument or pushes after a "no", and when the public tree as pushed does
// not install, build, typecheck, pass its tests and pack.
//
// Run by `pnpm test:packages`, not `pnpm test`: it builds, and it needs
// gitleaks, uv, cargo and the pnpm store that `pnpm install --frozen-lockfile`
// filled.
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { parse } from 'yaml';
import { runCommand, type CommandRunner, type Question } from '@scripts/production-terminal';
import { syncSDKs, type SyncDeps } from '@scripts/sdks-sync';

const repository = resolve('.');
const work = mkdtempSync(join(tmpdir(), 'sdks-sync-test-'));
const bare = join(work, 'public.git');
const synced = join(work, 'synced');
const TOKEN = 'sync-test-token-not-a-secret';

// No owner settings (signing, hooks, credential helpers) and a fixed
// identity, so the test runs the same on any machine.
const GIT_ENV = {
  GIT_CONFIG_GLOBAL: '/dev/null',
  GIT_CONFIG_NOSYSTEM: '1',
  GIT_AUTHOR_NAME: 'Sync Test',
  GIT_AUTHOR_EMAIL: 'sync-test@example.invalid',
  GIT_COMMITTER_NAME: 'Sync Test',
  GIT_COMMITTER_EMAIL: 'sync-test@example.invalid',
};

// Child commands without the outer vitest's variables, so the public tree's
// own vitest run is not taken for a worker of this one.
// Cargo shares this repository's target folder, so locked dependencies
// compiled once are not compiled again.
const CHILD_ENV = Object.fromEntries(Object.entries({ ...process.env, ...GIT_ENV, CARGO_TARGET_DIR: join(repository, 'packages/rust/target') })
  .filter(([name]) => !name.startsWith('VITEST')));

function run(command: string, args: readonly string[], cwd = repository): string {
  const result = spawnSync(command, args, { cwd, encoding: 'utf8', env: CHILD_ENV, maxBuffer: 64 * 1024 * 1024 });
  expect(result.status, `${command} ${args.join(' ')}\n${result.stdout}${result.stderr}`).toBe(0);
  return result.stdout;
}

type Recorded = { readonly command: string; readonly args: readonly string[]; readonly env: Readonly<Record<string, string>> };

function recordSync(answers: readonly string[]) {
  const commands: Recorded[] = [];
  const questions: Question[] = [];
  const printed: string[] = [];
  const pending = [...answers];
  const recordingRun: CommandRunner = async (command, args, options = {}) => {
    commands.push({ command, args, env: options.env ?? {} });
    return runCommand(command, args, { ...options, env: { ...GIT_ENV, ...options.env } });
  };
  const deps: SyncDeps = {
    run: recordingRun,
    ask: async (question) => {
      questions.push(question);
      return pending.shift() ?? '';
    },
    print: (line) => { printed.push(line); },
    repository,
    publicURL: bare,
  };
  return { deps, commands, questions, printed };
}

const head = run('git', ['rev-parse', 'HEAD']).trim();
const branch = `sync/${head}`;
const listRefs = (): string => run('git', ['-C', bare, 'for-each-ref', '--format=%(refname) %(objectname)']);
const isPush = ({ command, args }: Recorded): boolean => command === 'git' && args.includes('push');

// The public repository as GitHub creates it: `main` with one README.
function createPublicRepository(): void {
  const seed = join(work, 'seed');
  run('git', ['init', '--quiet', '--bare', '--initial-branch=main', bare]);
  run('git', ['init', '--quiet', '--initial-branch=main', seed]);
  run('sh', ['-c', 'printf "# paperfulpost-sdks\\n" > README.md && git add README.md && git commit --quiet -m "Initial commit"'], seed);
  run('git', ['push', '--quiet', bare, 'main'], seed);
}

const accepted = recordSync(['y', TOKEN]);
let refsBefore = '';

beforeAll(async () => {
  createPublicRepository();
  refsBefore = listRefs();
  await syncSDKs(accepted.deps, { commit: head, mainRef: 'HEAD' });
  run('git', ['clone', '--quiet', '--branch', branch, bare, synced]);
}, 300_000);

afterAll(() => { rmSync(work, { recursive: true, force: true }); });

describe('the synced tree', () => {
  const publicFiles = (): string[] => run('git', ['ls-files', '-z'], synced).split('\0').filter((path) => path !== '').toSorted();

  it('is the allowlisted files tracked at the commit, and nothing else', () => {
    const tracked = run('git', ['ls-tree', '-r', '-z', '--name-only', '--full-tree', head]).split('\0').filter((path) => path !== '');
    const packages = tracked.filter((path) => /^packages\/(paperful|paperful-mcp|python|rust|tools)\//u.test(path))
      .filter((path) => !path.startsWith('packages/rust/codegen/') && path !== 'packages/rust/examples/devtools_end_to_end.rs');
    const scaffolding = tracked.filter((path) => path.startsWith('sdk-repo/')).map((path) => path.slice('sdk-repo/'.length));
    expect(publicFiles()).toEqual([...packages, ...scaffolding, 'pnpm-lock.yaml'].toSorted());
  });

  it('holds no gitignored, environment, scratch or private generator path', () => {
    const files = publicFiles();
    expect(files.filter((path) => /(^|\/)(\.env[^/]*|tmp|node_modules|dist|target|codegen|__pycache__)(\/|$)/u.test(path))).toEqual([]);
    const ignored = spawnSync('git', ['check-ignore', '--no-index', '-z', '--stdin'], { cwd: repository, input: files.join('\0'), encoding: 'utf8' });
    expect(ignored.stdout.split('\0').filter((path) => path !== '')).toEqual([]);
  });

  it('carries this repository\'s locked versions', () => {
    type Lock = { overrides?: unknown; importers: Record<string, Record<string, Record<string, { version: string }> | undefined>>; packages: Record<string, { resolution: unknown }> };
    const ours = parse(readFileSync('pnpm-lock.yaml', 'utf8')) as Lock;
    const theirs = parse(readFileSync(join(synced, 'pnpm-lock.yaml'), 'utf8')) as Lock;
    expect(theirs.overrides).toBeUndefined();
    for (const [key, entry] of Object.entries(theirs.packages)) expect(entry.resolution, key).toEqual(ours.packages[key]?.resolution);
    const ourRoot = Object.assign({}, ...Object.values(ours.importers['.'] ?? {})) as Record<string, { version: string }>;
    for (const [name, entry] of Object.entries(theirs.importers['.']?.['devDependencies'] ?? {})) expect(entry.version, name).toBe(ourRoot[name]?.version);
    for (const folder of ['packages/paperful', 'packages/paperful-mcp']) expect(theirs.importers[folder], folder).toEqual(ours.importers[folder]);
    for (const path of ['packages/python/uv.lock', 'packages/rust/Cargo.lock']) {
      expect(readFileSync(join(synced, path), 'utf8'), path).toBe(run('git', ['show', `${head}:${path}`]));
    }
  });
});

describe('the push', () => {
  it('sends only refs/heads/sync/<commit>, never main or a tag, with the token outside every argument', () => {
    const pushes = accepted.commands.filter(isPush);
    expect(pushes).toHaveLength(1);
    const [push] = pushes;
    expect(push?.args.at(-1)).toBe(`refs/heads/${branch}:refs/heads/${branch}`);
    expect(push?.args.filter((arg) => /^(--all|--mirror|--tags|--follow-tags|--force|-f|--delete|-d)$|main|refs\/tags/u.test(arg))).toEqual([]);
    expect(push?.env['SDKS_SYNC_TOKEN']).toBe(TOKEN);
    expect(accepted.commands.filter(({ args }) => args.some((arg) => arg.includes(TOKEN)))).toEqual([]);
    expect(accepted.commands.filter(({ command, args }) => command === 'gh' || (command === 'git' && args.includes('tag')))).toEqual([]);
    expect(accepted.questions.map(({ hidden }) => hidden)).toEqual([false, true]);
    expect(accepted.printed.at(-1)).toContain(`https://github.com/rafael-kennedy/paperfulpost-sdks/compare/main...${branch}`);
    const mainBefore = refsBefore.split('\n').find((line) => line.startsWith('refs/heads/main '));
    expect(listRefs().trim().split('\n').toSorted()).toEqual([mainBefore, `refs/heads/${branch} ${run('git', ['rev-parse', 'HEAD'], synced).trim()}`].toSorted());
  });

  it('does not happen without a "y"', async () => {
    const declined = recordSync(['']);
    const refs = listRefs();
    await syncSDKs(declined.deps, { commit: head, mainRef: 'HEAD' });
    expect(declined.commands.filter(isPush)).toEqual([]);
    expect(declined.questions).toHaveLength(1);
    expect(listRefs()).toBe(refs);
  }, 120_000);
});

// What the public ci.yml runs, on the tree exactly as pushed.
describe('the public tree as pushed', () => {
  it('installs from the lockfile, builds, typechecks and passes the TypeScript tests', () => {
    run('pnpm', ['install', '--offline', '--frozen-lockfile', '--ignore-scripts'], synced);
    run('pnpm', ['build:sdk'], synced);
    run('pnpm', ['typecheck'], synced);
    run('pnpm', ['test'], synced);
  }, 300_000);

  it('passes the Python and Rust tests', () => {
    const python = join(synced, 'packages/python');
    run('uv', ['sync', '--frozen', '--no-install-project', '--no-build'], python);
    run('uv', ['run', '--frozen', '--no-sync', 'pytest', '-q'], python);
    run('cargo', ['test', '--locked', '--quiet', '--manifest-path', 'packages/rust/Cargo.toml'], synced);
  }, 900_000);

  it('packs every package clean, without --allow-dirty', () => {
    run(process.execPath, ['packages/tools/check-packages.mjs', join(work, 'packed')], synced);
  }, 600_000);
});
