// What `pnpm sdks:sync` sends to the public SDK repository, and how. Only
// files tracked at one commit leave, by `git archive` of that commit, never
// the working tree, and only inside the allowlist below. Pushing the sync
// branch is the publication point: a pushed branch is public for good. So
// the owner reviews the file list and diff stat first, and the push names
// one `refs/heads/sync/<commit>` ref and nothing else: never `main`, never a
// tag, and no `gh`. The owner opens and merges the pull request in the
// browser.
import { cpSync, mkdirSync, mkdtempSync, readdirSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, relative } from 'node:path';
import { renderSDKsLockfile } from './render-sdks-lockfile.ts';
import { stopScript, type Asker, type CommandOptions, type CommandRunner } from './production-terminal.ts';

const SDKS_REPOSITORY = 'rafael-kennedy/paperfulpost-sdks';
export const SDKS_PUSH_URL = `https://github.com/${SDKS_REPOSITORY}.git`;

// Sent as they are, at the same paths.
const PACKAGE_FOLDERS = ['packages/paperful/', 'packages/paperful-mcp/', 'packages/python/', 'packages/rust/', 'packages/tools/'];
// Inside those, kept here: the private code generator, and an example that
// only this repository's end-to-end test runs.
const PRIVATE_PATHS = ['packages/rust/codegen/', 'packages/rust/examples/devtools_end_to_end.rs'];
// The public repository's own root files, sent to its root.
const SCAFFOLDING_FOLDER = 'sdk-repo/';
// Derived at sync time, never taken from sdk-repo/.
const DERIVED_FILES = ['pnpm-lock.yaml'];

// Never sent, wherever it sits: environment files, scratch and build output.
const FORBIDDEN = /(^|\/)(\.env[^/]*|tmp|node_modules|dist|target|__pycache__|\.venv|codegen)(\/|$)/u;
const COMMIT_ID = /^[0-9a-f]{40}([0-9a-f]{24})?$/u;
// Blobs only: a symlink could point outside the tree, a submodule at
// anything.
const FILE_MODES = new Set(['100644', '100755']);

// gitleaks over the exported tree, with its default rules. The one allowed
// match is the public test vector of the Standard Webhooks specification,
// which the packages' tests use so any library can check our signatures.
const GITLEAKS_CONFIG = `[extend]
useDefault = true

[[allowlists]]
description = "Standard Webhooks specification test vector"
regexTarget = "match"
regexes = ['''whsec_MfKQ9r8GKYqrTwjUPD8ILPZIo2LaLaSw''']
`;

// The public path of a file tracked here, or null when it is not sent.
// Throws on a tracked file in the allowlist that must never leave.
function mapSyncPath(path: string): string | null {
  const isPackage = PACKAGE_FOLDERS.some((folder) => path.startsWith(folder));
  const isScaffolding = path.startsWith(SCAFFOLDING_FOLDER);
  if (!isPackage && !isScaffolding) return null;
  if (PRIVATE_PATHS.some((prefix) => path === prefix || path.startsWith(prefix))) return null;
  if (FORBIDDEN.test(path)) stopScript(`sdks:sync: ${path} is tracked inside the sync allowlist and must never be public. Untrack it or move it.`);
  const target = isScaffolding ? path.slice(SCAFFOLDING_FOLDER.length) : path;
  if (isScaffolding && (DERIVED_FILES.includes(target) || PACKAGE_FOLDERS.some((folder) => target.startsWith(folder)))) {
    stopScript(`sdks:sync: ${path} would overwrite ${target}, which the sync writes itself.`);
  }
  return target;
}

async function runGit(run: CommandRunner, args: readonly string[], options: CommandOptions = {}): Promise<string> {
  const result = await run('git', args, options);
  if (result.code !== 0) stopScript(`sdks:sync: git ${args[0] ?? ''} failed: ${result.stderr.trim()}`);
  return result.stdout;
}

const splitNul = (text: string): string[] => text.split('\0').filter((entry) => entry !== '');

type ExportOptions = {
  readonly run: CommandRunner;
  // The root of this repository.
  readonly repository: string;
  readonly commit: string;
  // An empty folder the public tree is written to.
  readonly into: string;
};

// `git ls-tree` of the commit, each sent path with its public path.
async function listSyncFiles({ run, repository, commit }: ExportOptions): Promise<[string, string][]> {
  const listing = splitNul(await runGit(run, ['-C', repository, 'ls-tree', '-r', '-z', '--full-tree', commit]));
  const picked: [string, string][] = [];
  for (const entry of listing) {
    const [meta = '', path = ''] = entry.split('\t');
    const target = mapSyncPath(path);
    if (target === null) continue;
    if (!FILE_MODES.has(meta.split(' ')[0] ?? '')) stopScript(`sdks:sync: ${path} is not a plain file (${meta}).`);
    picked.push([path, target]);
  }
  // A tracked file that the ignore rules here would ignore is a mistake
  // waiting to leave (a build output or a scratch file added by force).
  const ignored = await run('git', ['-C', repository, 'check-ignore', '--no-index', '-z', '--stdin'], { input: picked.map(([path]) => `${path}\0`).join('') });
  if (ignored.code > 1) stopScript(`sdks:sync: git check-ignore failed: ${ignored.stderr.trim()}`);
  if (ignored.stdout !== '') stopScript(`sdks:sync: these tracked files match .gitignore and are not sent: ${splitNul(ignored.stdout).join(', ')}`);
  return picked;
}

const readAt = async (options: ExportOptions, path: string): Promise<string> => runGit(options.run, ['-C', options.repository, 'show', `${options.commit}:${path}`]);

function listTree(folder: string): string[] {
  return readdirSync(folder, { recursive: true, withFileTypes: true })
    .filter((entry) => !entry.isDirectory())
    .map((entry) => relative(folder, join(entry.parentPath, entry.name)))
    .toSorted();
}

// Writes the public tree for one commit into `into` and returns its files.
// Reads only the commit: nothing from the working tree can leave.
async function exportSDKsTree(options: ExportOptions): Promise<string[]> {
  const { run, repository, commit, into } = options;
  if (!COMMIT_ID.test(commit)) stopScript(`sdks:sync: ${commit} is not a full commit ID.`);
  const picked = await listSyncFiles(options);
  const staging = mkdtempSync(join(tmpdir(), 'sdks-export-'));
  try {
    const archive = join(staging, 'export.tar');
    await runGit(run, ['-C', repository, '--literal-pathspecs', 'archive', '--format=tar', `--output=${archive}`, commit, '--', ...picked.map(([path]) => path)]);
    const extracted = join(staging, 'tree');
    mkdirSync(extracted);
    const untar = await run('tar', ['-xf', archive, '-C', extracted]);
    if (untar.code !== 0) stopScript(`sdks:sync: tar failed: ${untar.stderr.trim()}`);
    const sent = picked.map(([path]) => path).toSorted();
    if (JSON.stringify(listTree(extracted)) !== JSON.stringify(sent)) stopScript('sdks:sync: git archive wrote other files than the ones listed.');
    for (const [path, target] of picked) {
      mkdirSync(dirname(join(into, target)), { recursive: true });
      renameSync(join(extracted, path), join(into, target));
    }
  } finally {
    rmSync(staging, { recursive: true, force: true });
  }
  writeFileSync(join(into, 'pnpm-lock.yaml'), renderSDKsLockfile({
    privateLock: await readAt(options, 'pnpm-lock.yaml'),
    publicManifest: await readAt(options, `${SCAFFOLDING_FOLDER}package.json`),
    publicWorkspace: await readAt(options, `${SCAFFOLDING_FOLDER}pnpm-workspace.yaml`),
  }));
  return listTree(into);
}

export type SyncDeps = {
  readonly run: CommandRunner;
  readonly ask: Asker;
  readonly print: (line: string) => void;
  readonly repository: string;
  // Where the sync branch is pushed: SDKS_PUSH_URL, or a local bare
  // repository in tests.
  readonly publicURL: string;
};

type SyncOptions = {
  // The commit to send, or a name for it; it must be on `mainRef`.
  readonly commit: string;
  // `origin/main`, fetched just before.
  readonly mainRef: string;
};

async function resolveCommit(deps: SyncDeps, { commit, mainRef }: SyncOptions): Promise<string> {
  const resolved = (await runGit(deps.run, ['-C', deps.repository, 'rev-parse', '--verify', '--end-of-options', `${commit}^{commit}`])).trim();
  const onMain = await deps.run('git', ['-C', deps.repository, 'merge-base', '--is-ancestor', resolved, mainRef]);
  if (onMain.code !== 0) stopScript(`sdks:sync: ${resolved} is not on ${mainRef}. Sync only merged commits.`);
  return resolved;
}

async function scanSecrets(deps: SyncDeps, work: string, tree: string): Promise<void> {
  const config = join(work, 'gitleaks.toml');
  writeFileSync(config, GITLEAKS_CONFIG);
  // From `work`, which has no .gitleaksignore; inline gitleaks:allow
  // comments in the tree are not honored.
  const scan = await deps.run('gitleaks', ['dir', '--no-banner', '--redact', '--ignore-gitleaks-allow', '--config', config, '--gitleaks-ignore-path', work, tree], { cwd: work });
  if (scan.code !== 0) stopScript(`sdks:sync: gitleaks found something key-shaped in the tree. Nothing was pushed.\n${scan.stdout}${scan.stderr}`);
}

// A clone of the public `main` with the tree committed on `sync/<commit>`,
// or null when the tree is what `main` already holds.
async function commitTree(deps: SyncDeps, { work, tree, commit }: { work: string; tree: string; commit: string }): Promise<string | null> {
  const clone = join(work, 'public');
  const git = async (args: readonly string[]) => runGit(deps.run, ['-C', clone, ...args]);
  await runGit(deps.run, ['clone', '--quiet', '--no-tags', '--single-branch', '--branch', 'main', '--depth', '1', deps.publicURL, clone]);
  await git(['checkout', '--quiet', '-b', `sync/${commit}`]);
  // One way: the sync replaces everything, so a change made there is undone.
  await git(['rm', '-r', '--quiet', '--ignore-unmatch', '--', '.']);
  cpSync(tree, clone, { recursive: true });
  await git(['add', '--all']);
  if ((await git(['status', '--porcelain'])).trim() === '') return null;
  await git(['-c', 'core.hooksPath=/dev/null', 'commit', '--quiet', '--no-verify', '-m', `Sync from paperfulpost ${commit}`]);
  return clone;
}

// Hands the token to git from the environment for this one push, never
// storing it: the empty helper first drops any configured helper, so no
// keychain keeps it.
const CREDENTIAL_HELPER = '!f() { test "$1" = get && echo username=x-access-token && echo "password=$SDKS_SYNC_TOKEN"; }; f';

export async function syncSDKs(deps: SyncDeps, options: SyncOptions): Promise<void> {
  const commit = await resolveCommit(deps, options);
  const work = mkdtempSync(join(tmpdir(), 'sdks-sync-'));
  try {
    const tree = join(work, 'tree');
    mkdirSync(tree);
    const files = await exportSDKsTree({ run: deps.run, repository: deps.repository, commit, into: tree });
    await scanSecrets(deps, work, tree);
    const clone = await commitTree(deps, { work, tree, commit });
    if (clone === null) {
      deps.print(`The public main already holds ${commit}'s tree. Nothing to sync.`);
      return;
    }
    const branch = `sync/${commit}`;
    deps.print(`Files on ${branch} (${files.length}):\n${files.join('\n')}\n`);
    deps.print(`Against the public main:\n${await runGit(deps.run, ['-C', clone, 'diff', '--stat', 'main', 'HEAD'])}`);
    deps.print(`For the full diff: git -C ${clone} diff main HEAD (in another terminal, before answering).`);
    const answer = await deps.ask({ text: `Push ${branch} to ${SDKS_REPOSITORY}? Pushing makes these files public for good. [y/N] `, hidden: false });
    if (answer !== 'y') {
      deps.print('Nothing was pushed.');
      return;
    }
    const token = await deps.ask({ text: 'Fine-grained token for paperfulpost-sdks (not shown): ', hidden: true });
    if (token === '') stopScript('sdks:sync: no token given. Nothing was pushed.');
    const refspec = `refs/heads/${branch}:refs/heads/${branch}`;
    await runGit(deps.run, ['-C', clone, '-c', 'credential.helper=', '-c', `credential.helper=${CREDENTIAL_HELPER}`, 'push', '--no-follow-tags', '--quiet', deps.publicURL, refspec], {
      env: { SDKS_SYNC_TOKEN: token, GIT_TERMINAL_PROMPT: '0' },
    });
    deps.print(`Pushed. Open the pull request, wait for CI, then merge:\nhttps://github.com/${SDKS_REPOSITORY}/compare/main...${branch}?expand=1`);
  } finally {
    rmSync(work, { recursive: true, force: true });
  }
}
