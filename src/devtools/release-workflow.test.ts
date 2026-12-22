// The public SDK repository's workflows, where a registry credential exists.
// Breaks when a change lets build code or an unapproved run reach an OIDC
// token, or weakens a supply chain control: a new trigger, wider
// permissions, id-token outside the three publish jobs, a publish job
// outside environment `release` or not after `build`, an action not pinned
// to a commit, a cache, an install that runs scripts or ignores the lockfile,
// a Python build or install outside the hash-pinned backend, a missing audit,
// an unchecked download, a `${{` expression in a shell script, a missing
// ancestor-of-main check, a crates job that compiles or skips the archive
// comparison, an MCP registry publish, or in ci.yml any id-token, any job
// permissions beyond `contents: read`, or a `write-all` shorthand. Also: no workflow in this private
// repository requests id-token.
import { readdirSync, readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { parse } from 'yaml';

type Step = { readonly uses?: string; readonly run?: string; readonly with?: Record<string, unknown>; readonly env?: Record<string, unknown> };
type ActionsJob = { readonly permissions?: unknown; readonly environment?: unknown; readonly needs?: unknown; readonly steps?: readonly Step[] };
type Workflow = { readonly on?: unknown; readonly permissions?: unknown };
type WorkflowName = 'ci' | 'release';

const PUBLIC_WORKFLOWS = 'sdk-repo/.github/workflows';
const PUBLISH_JOBS = ['npm', 'pypi', 'crates'];
const PUBLISH_PERMISSIONS = { contents: 'read', 'id-token': 'write' };

const readWorkflow = (name: WorkflowName): string => readFileSync(`${PUBLIC_WORKFLOWS}/${name}.yml`, 'utf8');
const runOf = (steps: readonly Step[] | undefined): string => (steps ?? []).map((step) => step.run ?? '').join('\n');

// Every key anywhere under a value, with its value.
function listEntries(value: unknown): [string, unknown][] {
  if (Array.isArray(value)) return value.flatMap(listEntries);
  if (typeof value !== 'object' || value === null) return [];
  return Object.entries(value).flatMap(([key, inner]) => [[key, inner] as [string, unknown], ...listEntries(inner)]);
}

// Each shell command line of a script, with backslash continuations joined.
const listCommands = (script: string): string[] => script.replaceAll('\\\n', ' ').split(/\n|&&|;|\(|\)/u).map((line) => line.trim());

function findStepProblems(where: string, step: Step): string[] {
  const problems: string[] = [];
  if (step.uses !== undefined && !/^[\w.-]+\/[\w./-]+@[0-9a-f]{40}$/u.test(step.uses)) problems.push(`${where}: ${step.uses} is not pinned to a commit SHA`);
  if (step.uses?.startsWith('pnpm/action-setup') === true) problems.push(`${where}: pnpm/action-setup (pnpm comes from corepack)`);
  if (step.uses?.startsWith('actions/checkout@') === true && step.with?.['persist-credentials'] !== false) problems.push(`${where}: checkout keeps credentials`);
  const run = step.run ?? '';
  if (run.includes('${{')) problems.push(`${where}: \${{ inside run (pass it through env)`);
  const download = run.search(/\b(curl|wget)\b/u);
  if (download >= 0 && !run.slice(download).includes('sha256sum -c')) problems.push(`${where}: a download without sha256sum -c after it`);
  for (const command of listCommands(run)) {
    if (/^pnpm (install|i|add)\b/u.test(command) && !(command.includes('--frozen-lockfile') && command.includes('--ignore-scripts'))) problems.push(`${where}: ${command}`);
    if (/^uv build\b/u.test(command) && !(command.includes('--build-constraint') && command.includes('--require-hashes'))) problems.push(`${where}: ${command}`);
    // The project itself is never built outside build-constraints.txt.
    if (/^uv sync\b/u.test(command) && !(command.includes('--frozen') && command.includes('--no-install-project'))) problems.push(`${where}: ${command}`);
    if (/^uv run\b/u.test(command) && !(command.includes('--frozen') && /--no-sync|--no-project/u.test(command))) problems.push(`${where}: ${command}`);
    if (/^uv (pip|tool|add)\b|^uvx\b|^pip3? install\b/u.test(command)) problems.push(`${where}: ${command}`);
  }
  return problems;
}

function findWorkflowProblems(name: WorkflowName, text: string): string[] {
  const workflow = parse(text) as Workflow;
  // `jobs` is a glossary-banned identifier (a signature request), so by key.
  const jobTable = (parse(text) as Record<string, Record<string, ActionsJob> | undefined>)['jobs'] ?? {};
  const actionsJobs = Object.entries(jobTable);
  const problems: string[] = [];
  const check = (ok: boolean, problem: string): void => {
    if (!ok) problems.push(`${name}: ${problem}`);
  };

  const triggers = { ci: { pull_request: null, push: { branches: ['main'] } }, release: { push: { tags: ['v*'] } } }[name];
  check(JSON.stringify(workflow.on) === JSON.stringify(triggers), `triggers ${JSON.stringify(workflow.on)}`);
  const permissions = { ci: { contents: 'read' }, release: {} }[name];
  check(JSON.stringify(workflow.permissions) === JSON.stringify(permissions), `top-level permissions ${JSON.stringify(workflow.permissions)}`);
  for (const match of text.matchAll(/\bsecrets\.(\w+)/gu)) check(match[1] === 'GITHUB_TOKEN', `uses secrets.${match[1] ?? ''}`);
  check(!text.includes('mcp-publisher'), 'runs mcp-publisher');
  for (const [key, value] of listEntries(workflow)) check(!key.toLowerCase().includes('cache') || value === false, `${key}: ${JSON.stringify(value)} (no caches)`);
  // `write-all` grants id-token too; `read-all` grants more than needed.
  for (const [key, value] of listEntries(parse(text))) check(key !== 'permissions' || typeof value !== 'string', `permissions: ${String(value)} (list each scope)`);

  for (const [jobName, actionsJob] of actionsJobs) {
    const where = `${name} ${jobName}`;
    const holdsToken = JSON.stringify(actionsJob.permissions ?? {}).includes('id-token');
    check(!holdsToken || (name === 'release' && PUBLISH_JOBS.includes(jobName)), `${jobName} requests id-token`);
    for (const [index, step] of (actionsJob.steps ?? []).entries()) problems.push(...findStepProblems(`${where} step ${index + 1}`, step));
  }

  const audited = (scope: string, script: string): void => {
    for (const audit of [/\bpnpm audit\b/u, /\bpip-audit\b/u, /\bcargo[- ]audit"? audit\b/u]) check(audit.test(script), `${scope} lacks ${audit.source}`);
  };
  if (name === 'ci') {
    check(!text.includes('id-token'), 'requests id-token');
    for (const [jobName, actionsJob] of actionsJobs) {
      check(actionsJob.permissions === undefined || JSON.stringify(actionsJob.permissions) === JSON.stringify({ contents: 'read' }), `${jobName} permissions ${JSON.stringify(actionsJob.permissions)}`);
    }
    audited('ci', actionsJobs.map(([, actionsJob]) => runOf(actionsJob.steps)).join('\n'));
    return problems;
  }

  check(JSON.stringify(actionsJobs.map(([jobName]) => jobName).sort()) === JSON.stringify(['build', ...PUBLISH_JOBS].sort()), `jobs ${actionsJobs.map(([jobName]) => jobName).join(', ')}`);
  const build = jobTable['build'];
  check(JSON.stringify(build?.permissions) === JSON.stringify({ contents: 'read' }), `build permissions ${JSON.stringify(build?.permissions)}`);
  const buildRun = runOf(build?.steps);
  audited('build', buildRun);
  check(/git merge-base --is-ancestor \S+ origin\/main/u.test(buildRun), 'build lacks the ancestor-of-origin/main check');
  check(/\$TAG|process\.env\.TAG/u.test(buildRun), 'build does not compare the tag with the versions');

  for (const jobName of PUBLISH_JOBS) {
    const actionsJob = jobTable[jobName];
    const run = runOf(actionsJob?.steps);
    const environment = typeof actionsJob?.environment === 'object' && actionsJob.environment !== null ? (actionsJob.environment as { name?: unknown }).name : actionsJob?.environment;
    check(environment === 'release', `${jobName} is not in environment release`);
    check(actionsJob?.needs === 'build' || JSON.stringify(actionsJob?.needs) === '["build"]', `${jobName} does not need build`);
    check(JSON.stringify(actionsJob?.permissions) === JSON.stringify(PUBLISH_PERMISSIONS), `${jobName} permissions ${JSON.stringify(actionsJob?.permissions)}`);
    check(!/\b(pnpm|npx|uv|pip3?)\b|npm (install|ci|run|exec)\b|cargo (build|test|run|check|install)\b/u.test(run), `${jobName} runs build or install code`);
    const checksOut = (actionsJob?.steps ?? []).some((step) => step.uses?.startsWith('actions/checkout@') === true);
    check(!checksOut || jobName === 'crates', `${jobName} checks out the source`);
  }
  const npmRun = runOf(jobTable['npm']?.steps);
  check(npmRun.includes('npm --version'), 'npm lacks the npm --version check');
  for (const command of listCommands(npmRun).filter((line) => line.startsWith('npm publish'))) check(command.includes('--ignore-scripts'), `npm: ${command}`);
  const cratesRun = runOf(jobTable['crates']?.steps);
  const cargoCommands = listCommands(cratesRun).filter((line) => /^cargo (publish|package)\b/u.test(line));
  check(cargoCommands.some((line) => line.startsWith('cargo publish')), 'crates does not publish');
  for (const command of cargoCommands) check(command.includes('--no-verify') && command.includes('--locked'), `crates: ${command}`);
  check(/sha256sum -c/u.test(cratesRun) && /packages\/rust\/\*\.crate/u.test(cratesRun), 'crates skips the comparison with the built .crate');
  return problems;
}

describe('public SDK repository workflows', () => {
  it('hold a registry credential only in the approved publish jobs, which run no build code', () => {
    expect(readdirSync(PUBLIC_WORKFLOWS).sort()).toEqual(['ci.yml', 'release.yml']);
    expect([...findWorkflowProblems('ci', readWorkflow('ci')), ...findWorkflowProblems('release', readWorkflow('release'))]).toEqual([]);
  });

  // The checks above see what they claim to: each edit is one a careless
  // change could make, and each must be reported.
  it.each([
    ['release', 'id-token on build', '    permissions:\n      contents: read\n    outputs:', '    permissions:\n      contents: read\n      id-token: write\n    outputs:', 'build requests id-token'],
    ['release', 'a tag action', 'actions/checkout@3d3c42e5aac5ba805825da76410c181273ba90b1', 'actions/checkout@v7', 'not pinned'],
    ['release', 'an expression in a script', 'version="${TAG#v}"', 'version="${{ github.ref_name }}"', 'inside run'],
    ['release', 'a verified crates publish', 'cargo publish --locked --no-verify', 'cargo publish --locked', 'crates: cargo publish'],
    ['release', 'pip-audit installing the project', 'uv sync --frozen --no-install-project --no-build', 'uv sync --frozen --no-build', 'uv sync'],
    ['ci', 'a pull_request_target trigger', 'on:\n  pull_request:\n', 'on:\n  pull_request_target:\n', 'triggers'],
    ['ci', 'write-all on a job', '  checks:\n    runs-on:', '  checks:\n    permissions: write-all\n    runs-on:', 'permissions: write-all'],
    ['ci', 'id-token on a job', '  checks:\n    runs-on:', '  checks:\n    permissions:\n      id-token: write\n    runs-on:', 'requests id-token'],
    ['ci', 'a cache', '          enable-cache: false', '          enable-cache: true', 'no caches'],
  ] as const)('report %s: %s', (name, label, from, to, problem) => {
    const text = readWorkflow(name);
    expect(text, label).toContain(from);
    expect(findWorkflowProblems(name, text.replace(from, to)).join('\n'), label).toContain(problem);
  });

  it('let no workflow in this private repository request id-token', () => {
    const files = readdirSync('.github/workflows').filter((file) => /\.ya?ml$/u.test(file));
    expect(files.length).toBeGreaterThan(0);
    expect(files.filter((file) => readFileSync(`.github/workflows/${file}`, 'utf8').includes('id-token'))).toEqual([]);
  });
});
