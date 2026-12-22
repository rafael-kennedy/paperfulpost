// `pnpm release:first`: the first npm and crates.io publish of a version,
// by hand, from the owner's clone of this repository at the tip of `main`.
// Later versions publish from release.yml by trusted publishing; PyPI's
// first release does too (its pending publisher), so no PyPI token exists.
//
// A publish cannot be undone, so the order is fixed and every doubt stops
// the script with nothing published:
//   1. owner's machine, tools, a clean clone at `origin/main`, no registry
//      login on the machine, GitHub settings that gate the release workflow,
//      and the public `ci` workflow passed on this very commit
//   2. frozen install with scripts off, then check-packages.mjs, which
//      compiles and packs everything into a new folder
//   3. no tracked file changed; artifacts named and versioned as the
//      manifests; the crate repackages to the same bytes; the three
//      dependency audits pass; no credential hook appeared in the cargo or
//      npm configuration
//   4. registries: each package absent (publish) or holding these very
//      bytes (skip, a re-run); anything else stops
//   5. each file list, and the owner's `y`
//   6. only now `npm login` and `cargo login`, the publishes of those same
//      checked files, and `npm logout` and `cargo logout` in one `finally`
// So no registry credential exists while third-party code compiles.
// Residual: that code could leave something behind that acts after the
// login. Step 3 refuses the known configuration hooks; a background
// process is not detected (README.md, R4).
import { createHash } from 'node:crypto';
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, join } from 'node:path';
import {
  checkPublicClone, checkTools, checkTrackedClean, confirm, git, readArray, readPath, refuseOutsideOwnerMachine, sha256File, stop, SDKS_OWNER, SDKS_REPOSITORY,
  type Asker, type HTTPReader, type Runner,
} from './release-terminal.ts';

const SCRIPT = 'pnpm release:first';
const NPM_REGISTRY = 'https://registry.npmjs.org/';
const CRATES_API = 'https://crates.io/api/v1/crates/';
const GITHUB_API = `https://api.github.com/repos/${SDKS_REPOSITORY}`;
const RUST_MANIFEST = ['--manifest-path', 'packages/rust/Cargo.toml'];

export type ReleaseFirstDeps = {
  readonly run: Runner;
  readonly ask: Asker;
  readonly print: (line: string) => void;
  readonly readHTTP: HTTPReader;
  readonly env: Readonly<Record<string, string | undefined>>;
  // The root of the clone.
  readonly root: string;
};

const TOOLS = [
  ['git', ['--version']], ['corepack', ['--version']], ['npm', ['--version']], ['uv', ['--version']], ['cargo', ['--version']], ['tar', ['--version']],
] as const;

// A registry credential on the machine before the build would be within
// reach of every install and build script.
const TOKEN_VARIABLES = ['NPM_TOKEN', 'NODE_AUTH_TOKEN', 'NPM_CONFIG__AUTH', 'CARGO_REGISTRY_TOKEN', 'CARGO_REGISTRIES_CRATES_IO_TOKEN'];

const cargoHomeOf = (env: ReleaseFirstDeps['env']): string => env['CARGO_HOME'] ?? join(env['HOME'] ?? '', '.cargo');

// Settings that hand a later login's token to a program: cargo's
// credential providers, npm's token helper. Build code could plant one.
const CREDENTIAL_HOOKS: readonly (readonly [file: (env: ReleaseFirstDeps['env']) => string, pattern: RegExp])[] = [
  [(env) => join(cargoHomeOf(env), 'config.toml'), /credential-provider|credential-process/u],
  [(env) => join(cargoHomeOf(env), 'config'), /credential-provider|credential-process/u],
  [(env) => join(env['HOME'] ?? '', '.npmrc'), /token-?helper/iu],
];

function checkNoCredentialHook(env: ReleaseFirstDeps['env']): void {
  for (const [fileOf, pattern] of CREDENTIAL_HOOKS) {
    const path = fileOf(env);
    if (existsSync(path) && pattern.test(readFileSync(path, 'utf8'))) {
      stop(`${path} sets a credential provider or token helper, which would receive the registry login. Remove it (and find out what wrote it) before publishing. Nothing was published.`);
    }
  }
}

async function checkNoRegistryLogin(deps: ReleaseFirstDeps): Promise<void> {
  const set = TOKEN_VARIABLES.filter((name) => (deps.env[name] ?? '') !== '');
  if (set.length > 0) stop(`Unset ${set.join(', ')} in this shell first: no registry credential may exist before the build.`);
  const whoami = await deps.run('npm', ['whoami', `--registry=${NPM_REGISTRY}`]);
  if (whoami.code === 0) stop(`npm is logged in here (${whoami.stdout.trim()}). Run \`npm logout\` first: the script logs in after the build.`);
  if (!/E401|ENEEDAUTH/u.test(whoami.stderr)) stop(`Could not tell whether npm is logged in:\n${whoami.stderr.trim()}`);
  const cargoHome = cargoHomeOf(deps.env);
  for (const file of ['credentials.toml', 'credentials']) {
    const path = join(cargoHome, file);
    if (existsSync(path) && /token/u.test(readFileSync(path, 'utf8'))) stop(`cargo holds a registry token in ${path}. Run \`cargo logout\` first.`);
  }
}

type GitHubRead = (path: string) => Promise<unknown>;

// The release environment waits for the owner and admits only `v*` tags.
async function checkReleaseEnvironment(read: GitHubRead): Promise<void> {
  const environment = await read('/environments/release');
  const reviewers = readArray(environment, ['protection_rules']).filter((rule) => readPath(rule, ['type']) === 'required_reviewers')
    .flatMap((rule) => readArray(rule, ['reviewers']).map((reviewer) => readPath(reviewer, ['reviewer', 'login'])));
  if (!reviewers.includes(SDKS_OWNER)) stop(`Environment release has no required reviewer ${SDKS_OWNER} (R3).`);
  if (readPath(environment, ['prevent_self_review']) === true) stop('Environment release has "Prevent self-review" on, so you could not approve your own tag. Turn it off (R3).');
  const branchPolicy = readPath(environment, ['deployment_branch_policy']);
  if (readPath(branchPolicy, ['custom_branch_policies']) !== true || readPath(branchPolicy, ['protected_branches']) !== false) stop('Environment release must admit selected branches and tags only (R3).');
  const policies = readArray(await read('/environments/release/deployment-branch-policies'), ['branch_policies'])
    .map((policy) => `${String(readPath(policy, ['type']))}:${String(readPath(policy, ['name']))}`);
  if (JSON.stringify(policies) !== JSON.stringify(['tag:v*'])) stop(`Environment release must admit exactly the tag rule v*; it has ${policies.join(', ') || 'none'} (R3).`);
}

// `main` takes changes only by pull request, and `v*` tags are restricted.
async function checkRulesets(read: GitHubRead): Promise<void> {
  const mainRuleList = readArray(await read('/rules/branches/main'), []);
  const mainRules = new Set(mainRuleList.map((rule) => readPath(rule, ['type'])));
  const missing = ['pull_request', 'non_fast_forward', 'deletion'].filter((rule) => !mainRules.has(rule));
  const requiresCI = mainRuleList.some((rule) => readPath(rule, ['type']) === 'required_status_checks'
    && readArray(rule, ['parameters', 'required_status_checks']).some((check) => readPath(check, ['context']) === CI_CHECK));
  if (!requiresCI) missing.push(`required_status_checks ${CI_CHECK}`);
  if (missing.length > 0) stop(`The main branch ruleset lacks ${missing.join(', ')} (R3).`);
  const tagRulesets = readArray(await read('/rulesets'), []).filter((ruleset) => readPath(ruleset, ['target']) === 'tag' && readPath(ruleset, ['enforcement']) === 'active');
  for (const summary of tagRulesets) {
    const ruleset = await read(`/rulesets/${String(readPath(summary, ['id']))}`);
    const covers = readArray(ruleset, ['conditions', 'ref_name', 'include']).includes('refs/tags/v*');
    const rules = new Set(readArray(ruleset, ['rules']).map((rule) => readPath(rule, ['type'])));
    if (covers && ['creation', 'update', 'deletion'].every((rule) => rules.has(rule))) return;
  }
  stop('No active tag ruleset restricts creating, updating and deleting v* tags (R3).');
}

// The job of ci.yml, and its file: the check `main` requires, and the run
// that must have passed on the commit before anything is published.
const CI_CHECK = 'checks';
const CI_WORKFLOW = '.github/workflows/ci.yml';

// Every run of ci.yml on this commit finished and passed, and there is one.
// Still running, failed, cancelled or absent: stop.
async function checkCIPassed(read: GitHubRead, head: string): Promise<void> {
  const runs = readArray(await read(`/actions/runs?head_sha=${head}&per_page=100`), ['workflow_runs'])
    .filter((run) => readPath(run, ['path']) === CI_WORKFLOW && readPath(run, ['head_sha']) === head);
  const passed = runs.length > 0 && runs.every((run) => readPath(run, ['status']) === 'completed' && readPath(run, ['conclusion']) === 'success');
  if (!passed) {
    const states = runs.map((run) => `${String(readPath(run, ['status']))}/${String(readPath(run, ['conclusion']))}`).join(', ') || 'no run';
    stop(`The ci workflow has not passed on ${head} (${states}). Wait for it, or fix it on main, then run again.`);
  }
}

// The settings R3 in README.md makes, read without a token: the repository
// is public, so GitHub serves them to anyone.
async function checkGitHubSettings(readHTTP: HTTPReader, head: string): Promise<void> {
  const read: GitHubRead = async (path) => {
    const answer = await readHTTP(`${GITHUB_API}${path}`);
    if (answer.status !== 200) stop(`GitHub answered ${answer.status} for ${GITHUB_API}${path}. Check R3 in README.md, or wait out the rate limit.`);
    return answer.body;
  };
  const repository = await read('');
  if (readPath(repository, ['visibility']) !== 'public' || readPath(repository, ['default_branch']) !== 'main') stop(`${SDKS_REPOSITORY} must be public with default branch main.`);
  await checkReleaseEnvironment(read);
  await checkRulesets(read);
  await checkCIPassed(read, head);
}

// The one version every package carries.
function readVersion(root: string): string {
  const read = (path: string): string => readFileSync(join(root, path), 'utf8');
  const npmVersion = (path: string): unknown => readPath(JSON.parse(read(path)), ['version']);
  const versions = [
    npmVersion('packages/paperful/package.json'),
    npmVersion('packages/paperful-mcp/package.json'),
    /^version = "([^"]+)"$/mu.exec(read('packages/rust/Cargo.toml'))?.[1],
    /^version = "([^"]+)"$/mu.exec(read('packages/python/pyproject.toml'))?.[1],
  ];
  const [version] = versions;
  if (typeof version !== 'string' || !/^\d+\.\d+\.\d+$/u.test(version) || versions.some((other) => other !== version)) {
    stop(`The packages disagree on their version: ${versions.map(String).join(', ')}.`);
  }
  return version;
}

type Artifact = {
  readonly registry: 'npm' | 'crates.io';
  readonly name: string;
  readonly path: string;
  readonly files: readonly string[];
  readonly sha256: string;
  // npm's `dist.integrity` form.
  readonly sha512: string;
};

async function describeArtifact(run: Runner, { registry, name, path }: Pick<Artifact, 'registry' | 'name' | 'path'>): Promise<Artifact> {
  const listing = await run('tar', ['-tzf', path]);
  if (listing.code !== 0) stop(`tar could not list ${path}: ${listing.stderr.trim()}`);
  const bytes = readFileSync(path);
  return {
    registry, name, path,
    files: listing.stdout.split('\n').filter((line) => line !== ''),
    sha256: createHash('sha256').update(bytes).digest('hex'),
    sha512: `sha512-${createHash('sha512').update(bytes).digest('base64')}`,
  };
}

// The packed manifest names the package, the version, and (for the MCP
// server) the exact SDK version, not a workspace range.
async function checkPackedManifest(run: Runner, path: string, { name, version }: { name: string; version: string }): Promise<void> {
  const unpacked = await run('tar', ['-xzOf', path, 'package/package.json']);
  if (unpacked.code !== 0) stop(`tar could not read package.json in ${path}: ${unpacked.stderr.trim()}`);
  const manifest: unknown = JSON.parse(unpacked.stdout);
  const sdkRange = readPath(manifest, ['dependencies', 'paperfulpost']);
  if (readPath(manifest, ['name']) !== name || readPath(manifest, ['version']) !== version || (sdkRange !== undefined && sdkRange !== version)) {
    stop(`${path} does not hold ${name}@${version} with an exact SDK version.`);
  }
}

// The artifacts check-packages.mjs wrote, exactly the expected ones.
async function readArtifacts(run: Runner, out: string, version: string): Promise<Artifact[]> {
  const tarballs = [`paperfulpost-${version}.tgz`, `paperfulpost-mcp-${version}.tgz`];
  const crate = `paperfulpost-${version}.crate`;
  if (JSON.stringify(readdirSync(join(out, 'npm')).toSorted()) !== JSON.stringify(tarballs)) stop(`check-packages wrote other npm files than ${tarballs.join(' and ')}.`);
  if (JSON.stringify(readdirSync(join(out, 'rust'))) !== JSON.stringify([crate])) stop(`check-packages wrote other crates than ${crate}.`);
  const artifacts: Artifact[] = [];
  for (const name of ['paperfulpost', 'paperfulpost-mcp']) {
    const path = join(out, 'npm', `${name}-${version}.tgz`);
    await checkPackedManifest(run, path, { name, version });
    artifacts.push(await describeArtifact(run, { registry: 'npm', name, path }));
  }
  artifacts.push(await describeArtifact(run, { registry: 'crates.io', name: 'paperfulpost', path: join(out, 'rust', crate) }));
  return artifacts;
}

// `cargo publish` packs again from the source. It must give the bytes
// check-packages compiled, so what ships is what was checked.
async function checkCrateRepacks(run: Runner, { root, target, crate }: { root: string; target: string; crate: Artifact }): Promise<void> {
  const packed = await run('cargo', ['package', '--locked', '--no-verify', ...RUST_MANIFEST, '--target-dir', target], { cwd: root });
  if (packed.code !== 0) stop(`cargo package failed: ${packed.stderr.trim()}`);
  const again = join(target, 'package', basename(crate.path));
  if (!existsSync(again) || sha256File(again) !== crate.sha256) stop('cargo package --no-verify gave other bytes than the checked crate. Nothing was published.');
}

type Plan = 'publish' | 'skip';

// [version, checksum] of every published version, in the form the
// artifact carries (npm's integrity, crates.io's SHA-256).
function listPublished(artifact: Artifact, body: unknown): [unknown, unknown][] {
  if (artifact.registry === 'npm') {
    return Object.entries(readPath(body, ['versions']) ?? {}).map(([number, entry]) => [number, readPath(entry, ['dist', 'integrity'])]);
  }
  return readArray(body, ['versions']).map((entry) => [readPath(entry, ['num']), readPath(entry, ['checksum'])]);
}

// A first publish: the package is absent, or (a re-run after a partial
// publish) holds exactly these bytes at this version and nothing else.
async function planArtifact(readHTTP: HTTPReader, artifact: Artifact, version: string): Promise<Plan> {
  const answer = await readHTTP(artifact.registry === 'npm' ? `${NPM_REGISTRY}${artifact.name}` : `${CRATES_API}${artifact.name}`);
  if (answer.status === 404) return 'publish';
  if (answer.status !== 200) stop(`${artifact.registry} answered ${answer.status} for ${artifact.name}. Try again later.`);
  const published = listPublished(artifact, answer.body);
  const checksum = artifact.registry === 'npm' ? artifact.sha512 : artifact.sha256;
  if (JSON.stringify(published) !== JSON.stringify([[version, checksum]])) {
    stop(`${artifact.registry} already has ${artifact.name} (${published.map(([number]) => String(number)).join(', ') || 'no versions'}) and not these bytes. This is not a first publish: stop and check who published it (see "If a release you did not approve appears" in README.md).`);
  }
  return 'skip';
}

const describePlan = ({ registry, name, files, sha256 }: Artifact, version: string): string => [
  `${registry} ${name}@${version}, ${files.length} files, sha256 ${sha256}:`,
  ...files.map((file) => `  ${file}`),
].join('\n');

// Logs in, publishes the checked files, and logs out whatever happened.
async function publish(deps: ReleaseFirstDeps, { artifacts, target }: { artifacts: readonly Artifact[]; target: string }): Promise<void> {
  const { run, root } = deps;
  const npm = artifacts.filter((artifact) => artifact.registry === 'npm');
  const crates = artifacts.filter((artifact) => artifact.registry === 'crates.io');
  const must = async (command: string, args: readonly string[]): Promise<void> => {
    const result = await run(command, args, { cwd: root, visible: true });
    if (result.code !== 0) stop(`${command} ${args.slice(0, 2).join(' ')} failed (exit ${result.code}). Published so far is listed above; run again to finish.`);
  };
  try {
    if (npm.length > 0) await must('npm', ['login', `--registry=${NPM_REGISTRY}`]);
    if (crates.length > 0) {
      deps.print('Paste the crates.io token (scope publish-new, crate paperfulpost, 1 day) at the cargo prompt.');
      await must('cargo', ['login']);
    }
    // The SDK before the MCP server, which depends on it.
    for (const artifact of npm) {
      await must('npm', ['publish', artifact.path, '--access', 'public', '--ignore-scripts', `--registry=${NPM_REGISTRY}`]);
      deps.print(`Published ${artifact.name} to npm.`);
    }
    if (crates.length > 0) {
      await must('cargo', ['publish', '--locked', '--no-verify', ...RUST_MANIFEST, '--target-dir', target]);
      deps.print('Published paperfulpost to crates.io.');
    }
  } finally {
    const npmOut = await run('npm', ['logout', `--registry=${NPM_REGISTRY}`], { cwd: root });
    const cargoOut = await run('cargo', ['logout'], { cwd: root });
    // npm and cargo answer non-zero when nothing was logged in, which is
    // the goal; say so either way, and check by hand.
    deps.print(`npm logout: exit ${npmOut.code}; cargo logout: exit ${cargoOut.code}. Check with \`npm whoami\` (should fail) and that ~/.cargo/credentials.toml holds no token.`);
    deps.print('Now revoke the crates.io token: crates.io > Account Settings > API Tokens > first-publish > Revoke.');
  }
}

async function checkBeforeBuild(deps: ReleaseFirstDeps): Promise<void> {
  const { run, root } = deps;
  refuseOutsideOwnerMachine(SCRIPT, deps.env);
  await checkTools(run, SCRIPT, TOOLS);
  if ((await run('cargo', ['audit', '--version'])).code !== 0) stop(`${SCRIPT} needs cargo-audit: \`cargo install cargo-audit --locked\`, then run again.`);
  await checkPublicClone(run, root);
  const head = await git(run, root, ['rev-parse', 'HEAD']);
  if (head !== await git(run, root, ['rev-parse', 'origin/main'])) stop('HEAD is not the tip of origin/main. Check out main and pull.');
  // Untracked files too: there is no .gitignore here, and a stray file must
  // not sit next to what is packed. Before the install, which adds some.
  const status = await git(run, root, ['status', '--porcelain', '--untracked-files=all']);
  if (status !== '') stop(`The clone is not clean. Use a fresh clone (or \`git clean -fdx\`):\n${status}`);
  await checkNoRegistryLogin(deps);
  await checkGitHubSettings(deps.readHTTP, head);
}

// The audits release.yml's build job runs, on the same lockfiles. They read
// advisory databases and need no login. pip-audit runs without installing
// the project, so no build backend runs.
async function checkAudits(run: Runner, root: string): Promise<void> {
  const audits: [string, string[], string][] = [
    ['corepack', ['pnpm', 'audit', '--audit-level', 'high'], root],
    ['uv', ['sync', '--frozen', '--no-install-project', '--no-build'], join(root, 'packages/python')],
    ['uv', ['run', '--frozen', '--no-sync', 'pip-audit'], join(root, 'packages/python')],
    ['cargo', ['audit', '--file', 'packages/rust/Cargo.lock'], root],
  ];
  for (const [command, args, cwd] of audits) {
    const result = await run(command, args, { cwd, visible: true });
    if (result.code !== 0) stop(`${command} ${args.join(' ')} failed (exit ${result.code}). Nothing was published.`);
  }
}

async function buildAndCheck(deps: ReleaseFirstDeps, { out, target, version }: { out: string; target: string; version: string }): Promise<Artifact[]> {
  const { run, root } = deps;
  const head = await git(run, root, ['rev-parse', 'HEAD']);
  const install = await run('corepack', ['pnpm', 'install', '--frozen-lockfile', '--ignore-scripts'], { cwd: root, visible: true });
  if (install.code !== 0) stop('pnpm install failed. Nothing was published.');
  const checked = await run('node', ['packages/tools/check-packages.mjs', out], { cwd: root, visible: true });
  if (checked.code !== 0) stop('check-packages failed. Nothing was published.');
  if (await git(run, root, ['rev-parse', 'HEAD']) !== head) stop('HEAD moved during the build. Nothing was published.');
  await checkTrackedClean(run, root);
  const artifacts = await readArtifacts(run, out, version);
  const crate = artifacts.find((artifact) => artifact.registry === 'crates.io');
  if (crate !== undefined) await checkCrateRepacks(run, { root, target, crate });
  await checkAudits(run, root);
  checkNoCredentialHook(deps.env);
  return artifacts;
}

export async function releaseFirst(deps: ReleaseFirstDeps): Promise<void> {
  await checkBeforeBuild(deps);
  const version = readVersion(deps.root);
  const work = mkdtempSync(join(tmpdir(), 'release-first-'));
  try {
    const target = join(work, 'cargo-target');
    const artifacts = await buildAndCheck(deps, { out: join(work, 'packages'), target, version });
    const toPublish: Artifact[] = [];
    for (const artifact of artifacts) {
      if (await planArtifact(deps.readHTTP, artifact, version) === 'skip') deps.print(`${artifact.registry} already has ${artifact.name}@${version} with these bytes; skipping it.`);
      else toPublish.push(artifact);
    }
    if (toPublish.length === 0) {
      deps.print('Every package is already published. Nothing to do.');
      return;
    }
    for (const artifact of toPublish) {
      deps.print(describePlan(artifact, version));
      if (!await confirm(deps.ask, `Publish ${artifact.registry} ${artifact.name}@${version} with exactly these files? This cannot be undone.`)) {
        stop('Stopped at your answer. Nothing was published and no login happened.');
      }
    }
    await publish(deps, { artifacts: toPublish, target });
    deps.print(`Done. Next: R5 (trusted publishers) and R6 (tag v${version}) in README.md.`);
  } finally {
    rmSync(work, { recursive: true, force: true });
  }
}
