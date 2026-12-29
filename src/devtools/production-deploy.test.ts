// The production deploy with fake git, GitHub, Neon and Cloudflare, and a
// real database. Breaks when a deploy can start from a commit that did
// not pass CI, migrates before its restore point exists, deploys out of
// order or with a pending placeholder, deploys a Worker that binds one
// still unwritten, keeps a restore point past a passed smoke test, or
// drops one after a failed smoke test or once it is older than 7 days.
import { mkdir, mkdtemp, readFile, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import type { PGlite } from '@electric-sql/pglite';
import { afterAll, beforeAll, describe, expect, inject, it } from 'vitest';
import { z } from 'zod';
import { createCloudflareAPI, createNeonAPI } from '@scripts/production-apis';
import type { WorkerConfig } from '@scripts/production-config';
import { deployProduction, planWorkers, type DeployDeps } from '@scripts/production-deploy';
import type { CommandRunner } from '@scripts/production-terminal';
import { createPGliteRunner, openSnapshot } from '@/test-utils/test-database';

const COMMIT = 'abc1234def5678abc1234def5678abc1234def56';
const NOW = new Date('2026-12-22T12:00:00Z');
const AUD = 'a'.repeat(64);
const DAY = 24 * 60 * 60 * 1000;

const CONFIGS: Record<string, unknown> = {
  vault: { name: 'pfp-vault', main: 'vault.ts', env: { production: { name: 'pfp-vault' } } },
  auth: { name: 'pfp-auth', env: { production: { name: 'pfp-auth' } } },
  staff: { name: 'pfp-staff', main: 'staff.ts', env: { production: { name: 'pfp-staff', services: [{ binding: 'VAULT', service: 'pfp-vault' }], vars: { ACCESS_AUD: AUD } } } },
  api: { name: 'pfp-api', main: 'api.ts', env: { production: { name: 'pfp-api', kv_namespaces: [{ binding: 'OPS_ALERTS', id: 'f'.repeat(32) }], services: [{ binding: 'VAULT', service: 'pfp-vault' }] } } },
  site: { name: 'pfp-site', main: 'site.ts', env: { production: { name: 'pfp-site' } } },
};

async function makeRepoRoot(options: { smoke: boolean }): Promise<URL> {
  const root = await mkdtemp(join(tmpdir(), 'pfp-deploy-'));
  for (const [folder, config] of Object.entries(CONFIGS)) {
    await mkdir(join(root, 'workers', folder), { recursive: true });
    await writeFile(join(root, 'workers', folder, 'wrangler.jsonc'), `// ${folder}\n${JSON.stringify(config)}\n`);
  }
  await mkdir(join(root, 'scripts'), { recursive: true });
  await mkdir(join(root, 'src/site'), { recursive: true });
  await writeFile(join(root, 'src/site/site-launch.json'), JSON.stringify({ effectiveDate: null }));
  await writeFile(join(root, 'scripts/deploy-order.json'), JSON.stringify(['vault', 'auth', 'staff', 'api', 'site']));
  if (options.smoke) {
    await mkdir(join(root, 'e2e'), { recursive: true });
    await writeFile(join(root, 'e2e/production-smoke.e2e.ts'), '');
  }
  return pathToFileURL(`${root}/`);
}

type Fakes = { readonly events: string[]; readonly deps: DeployDeps };

function createFakes(pg: PGlite, options: { repoRoot: URL; ciConclusion?: string; failStep?: string; withoutSmokeKey?: boolean }): Fakes {
  const events: string[] = [];
  const git: Record<string, string> = {
    'git rev-parse --abbrev-ref HEAD': 'main', 'git status --porcelain': '', 'git fetch origin main': '',
    'git rev-parse HEAD': COMMIT, 'git rev-parse origin/main': COMMIT,
    [`gh run list --workflow ci.yml --commit ${COMMIT} --json status,conclusion`]: JSON.stringify([{ status: 'completed', conclusion: options.ciConclusion ?? 'success' }]),
  };
  const run: CommandRunner = async (command, args) => {
    const line = [command, ...args].join(' ');
    events.push(line);
    const stdout = git[line];
    return stdout === undefined ? { code: 1, stdout: '', stderr: `unexpected ${line}` } : { code: 0, stdout, stderr: '' };
  };
  const branches = [
    { id: 'br-main', name: 'main', created_at: '2026-01-01T00:00:00Z' },
    { id: 'br-old', name: 'pre-migrate-0000000', created_at: new Date(NOW.getTime() - 8 * DAY).toISOString() },
    { id: 'br-recent', name: 'pre-migrate-1111111', created_at: new Date(NOW.getTime() - DAY).toISOString() },
  ];
  const neon = createNeonAPI({
    apiKey: 'neon-test', projectID: 'proj-test',
    fetcher: async (url, init) => {
      const path = new URL(url).pathname.replace('/api/v2/projects/proj-test', '');
      const method = init.method ?? 'GET';
      if (method === 'POST') {
        const request = z.object({ branch: z.object({ name: z.string(), expires_at: z.string() }) }).parse(JSON.parse(z.string().parse(init.body)));
        events.push(`neon create ${request.branch.name} expires ${request.branch.expires_at}`);
        return Response.json({ branch: { id: 'br-new', name: request.branch.name, created_at: NOW.toISOString(), current_state: 'init' } }, { status: 201 });
      }
      if (method === 'DELETE') events.push(`neon delete ${path}`);
      if (path === '/branches/br-new') return Response.json({ branch: { id: 'br-new', name: 'pre-migrate-abc1234', created_at: NOW.toISOString(), current_state: 'ready' } });
      return Response.json({ branches });
    },
  });
  const cloudflare = createCloudflareAPI({
    accountID: 'acct-test', token: 'token-test',
    fetcher: async (url) => {
      events.push('access check');
      const result = url.endsWith('/access/apps')
        ? [{ id: 'app', name: 'Staff', type: 'self_hosted', domain: 'staff.paperfulpost.com', aud: AUD, allowed_idps: ['gh'], session_duration: '24h', policies: [{ decision: 'allow', include: [{ 'github-organization': { name: 'staff-org' } }] }] }]
        : [{ id: 'gh', type: 'github', name: 'GitHub' }];
      return Response.json({ success: true, errors: [], result });
    },
  });
  const deps: DeployDeps = {
    run,
    runStep: async (command, args) => {
      const line = [command, ...args].join(' ');
      events.push(line);
      return options.failStep !== undefined && line.includes(options.failStep) ? 1 : 0;
    },
    cloudflare,
    neon,
    openDatabase: async () => {
      events.push('migrate');
      return { runner: createPGliteRunner(pg), close: async () => undefined };
    },
    repoRoot: options.repoRoot,
    now: () => NOW,
    sleep: async () => undefined,
    print: () => undefined,
    hasSmokeTestKey: options.withoutSmokeKey !== true,
  };
  return { events, deps };
}

describe('deployProduction', () => {
  let pg: PGlite;
  beforeAll(async () => {
    pg = await openSnapshot(inject('testDatabaseSnapshot'));
  });
  afterAll(async () => {
    await pg.close();
  });

  it('checks the commit, drops expired restore points, builds, checks Access, takes a restore point, migrates, deploys in order, smoke tests, then drops the restore point', async () => {
    const fakes = createFakes(pg, { repoRoot: await makeRepoRoot({ smoke: true }) });
    await deployProduction(fakes.deps);
    const steps = fakes.events.filter((event) => !event.startsWith('git ') && event !== 'access check');
    expect(steps).toEqual([
      `gh run list --workflow ci.yml --commit ${COMMIT} --json status,conclusion`,
      'neon delete /branches/br-old',
      'pnpm build',
      'pnpm docs:build',
      'pnpm site:build --production',
      `neon create pre-migrate-abc1234 expires ${new Date(NOW.getTime() + 7 * DAY).toISOString()}`,
      'migrate',
      'pnpm exec wrangler deploy --env production --config workers/vault/wrangler.jsonc',
      'pnpm exec wrangler deploy --env production --config workers/staff/wrangler.jsonc',
      'pnpm exec wrangler deploy --env production --config workers/api/wrangler.jsonc',
      'pnpm exec wrangler deploy --env production --config workers/site/wrangler.jsonc',
      'pnpm exec playwright test e2e/production-smoke.e2e.ts --trace off',
      'neon delete /branches/br-new',
    ]);
    expect(fakes.events.indexOf('access check')).toBeLessThan(fakes.events.indexOf('migrate'));
  });

  // The legal pages' effective date is the site's first live day, recorded
  // once and never moved by a later deploy.
  it('records the first day the site goes live, and keeps it', async () => {
    const repoRoot = await makeRepoRoot({ smoke: true });
    const launchFile = new URL('src/site/site-launch.json', repoRoot);
    await deployProduction(createFakes(pg, { repoRoot, failStep: 'site:build' }).deps);
    expect(JSON.parse(await readFile(launchFile, 'utf8'))).toEqual({ effectiveDate: null });
    await deployProduction(createFakes(pg, { repoRoot }).deps);
    expect(JSON.parse(await readFile(launchFile, 'utf8'))).toEqual({ effectiveDate: NOW.toLocaleDateString('en-CA') });
    await writeFile(launchFile, JSON.stringify({ effectiveDate: '2026-12-01' }));
    await deployProduction(createFakes(pg, { repoRoot }).deps);
    expect(JSON.parse(await readFile(launchFile, 'utf8'))).toEqual({ effectiveDate: '2026-12-01' });
  });

  // Unapproved site copy must not hold back an app deploy.
  it('skips only the site when its production build refuses, and deploys the rest', async () => {
    const fakes = createFakes(pg, { repoRoot: await makeRepoRoot({ smoke: true }), failStep: 'site:build' });
    await deployProduction(fakes.deps);
    const deploys = fakes.events.filter((event) => event.includes('wrangler deploy'));
    expect(deploys.map((event) => event.split('workers/')[1])).toEqual(['vault/wrangler.jsonc', 'staff/wrangler.jsonc', 'api/wrangler.jsonc']);
  });

  it('keeps the restore point when the smoke test fails', async () => {
    const fakes = createFakes(pg, { repoRoot: await makeRepoRoot({ smoke: true }), failStep: 'playwright' });
    await expect(deployProduction(fakes.deps)).rejects.toMatchObject({ cause: expect.stringMatching(/Restore point pre-migrate-abc1234 is kept/u) });
    expect(fakes.events).not.toContain('neon delete /branches/br-new');
  });

  it('keeps the restore point for Neon to expire when there is no smoke test yet', async () => {
    const fakes = createFakes(pg, { repoRoot: await makeRepoRoot({ smoke: false }) });
    await deployProduction(fakes.deps);
    expect(fakes.events.at(-1)).toBe('pnpm exec wrangler deploy --env production --config workers/site/wrangler.jsonc');
  });

  it('keeps the restore point, and runs no smoke test, without the smoke key', async () => {
    const fakes = createFakes(pg, { repoRoot: await makeRepoRoot({ smoke: true }), withoutSmokeKey: true });
    await deployProduction(fakes.deps);
    expect(fakes.events.filter((event) => event.includes('playwright') || event.includes('br-new'))).toEqual([]);
  });

  it('stops before building, migrating or deploying when the commit has not passed CI', async () => {
    const fakes = createFakes(pg, { repoRoot: await makeRepoRoot({ smoke: true }), ciConclusion: 'failure' });
    await expect(deployProduction(fakes.deps)).rejects.toMatchObject({ cause: expect.stringMatching(/no passed ci run/u) });
    expect(fakes.events.filter((event) => !event.startsWith('git ') && !event.startsWith('gh '))).toEqual([]);
  });
});

describe('planWorkers', () => {
  const worker = (folder: string, main: string | null, production: Partial<NonNullable<WorkerConfig['production']>> = {}): WorkerConfig => ({
    folder, name: `pfp-${folder}`, main,
    production: { hyperdrive: [], kv_namespaces: [], r2_buckets: [], services: [], queues: { producers: [], consumers: [] }, vars: {}, ...production },
  });

  it('refuses a Worker that binds a skipped one, naming both', () => {
    const configs = [worker('auth', null), worker('api', 'api.ts', { services: [{ binding: 'AUTH', service: 'pfp-auth' }] })];
    expect(() => planWorkers(configs, ['auth', 'api'], () => undefined)).toThrow(expect.objectContaining({ cause: 'pfp-api binds pfp-auth, which is skipped; it cannot deploy without it.' }));
  });

  it('refuses a pending placeholder in a Worker it would deploy, and ignores one in a skipped Worker', () => {
    const pending = { kv_namespaces: [{ binding: 'OPS_ALERTS', id: 'pending:pfp-ops-alerts' }] };
    expect(() => planWorkers([worker('webhooks', 'webhooks.ts', pending)], ['webhooks'], () => undefined))
      .toThrow(expect.objectContaining({ cause: expect.stringContaining('webhooks: pfp-ops-alerts') }));
    expect(planWorkers([worker('auth', null, pending), worker('vault', 'vault.ts')], ['vault', 'auth'], () => undefined).map((config) => config.folder)).toEqual(['vault']);
  });
});
