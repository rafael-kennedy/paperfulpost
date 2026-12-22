// Breakage alarms for the Worker configs: what each production block
// binds and routes, what is never public, and the deploy order. APP_ENV is
// set only by .dev.vars locally and env.production at deploy. The
// intake-dev Worker is local only.
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import { RATE_LIMIT_RULES } from '@/rate-limits/rate-limits-contract';
import { WEBHOOK_DEAD_LETTER_MAX_RETRIES, WEBHOOK_DEAD_LETTER_QUEUE_NAME, WEBHOOK_MAX_CRASH_RETRIES, WEBHOOK_QUEUE_NAME } from '@/webhooks/webhooks-contract';

const bindingsShape = {
  hyperdrive: z.array(z.object({ binding: z.string(), id: z.string(), localConnectionString: z.string().optional() })).optional(),
  kv_namespaces: z.array(z.object({ binding: z.string(), id: z.string() })).optional(),
  r2_buckets: z.array(z.object({ binding: z.string(), bucket_name: z.string() })).optional(),
  services: z.array(z.object({ binding: z.string(), service: z.string() })).optional(),
  send_email: z.array(z.object({ name: z.string() })).optional(),
  ratelimits: z.array(z.object({ name: z.string(), namespace_id: z.string(), simple: z.object({ limit: z.number(), period: z.number() }) })).optional(),
  queues: z.object({
    producers: z.array(z.object({ binding: z.string(), queue: z.string() })).optional(),
    consumers: z.array(z.object({ queue: z.string(), max_retries: z.number().optional(), dead_letter_queue: z.string().optional() })).optional(),
  }).optional(),
};

const environmentSchema = z.object({
  ...bindingsShape,
  name: z.string(),
  vars: z.record(z.string(), z.string()).optional(),
  workers_dev: z.boolean().optional(),
  preview_urls: z.boolean().optional(),
  route: z.unknown().optional(),
  routes: z.array(z.object({ pattern: z.string(), custom_domain: z.boolean() })).optional(),
  observability: z.unknown().optional(),
  triggers: z.object({ crons: z.array(z.string()) }).optional(),
});

const configSchema = z.object({
  ...bindingsShape,
  // Every top-level Hyperdrive binding is a local one.
  hyperdrive: z.array(z.object({ binding: z.string(), id: z.string(), localConnectionString: z.string() })).optional(),
  name: z.string(),
  main: z.string().optional(),
  workers_dev: z.boolean().optional(),
  preview_urls: z.boolean().optional(),
  route: z.unknown().optional(),
  routes: z.unknown().optional(),
  assets: z.object({ directory: z.string() }).optional(),
  observability: z.unknown().optional(),
  vars: z.record(z.string(), z.string()).optional(),
  env: z.record(z.string(), environmentSchema).optional(),
});

const workersRoot = new URL('../../workers/', import.meta.url);

type Bindings = Pick<z.infer<typeof environmentSchema>, keyof typeof bindingsShape | 'vars'>;

// Set on the Worker by the secrets script, which a var of the same name in
// the config would block.
const NAMES_SET_OUTSIDE_CONFIG = new Set(['var OPERATOR_ALERT_EMAIL']);

// Each binding by kind and name, with the settings that must not differ
// between local and production (IDs, origins and logins do differ).
function listBindings(block: Bindings): Map<string, unknown> {
  return new Map<string, unknown>([
    ...(block.hyperdrive ?? []).map((entry) => [`hyperdrive ${entry.binding}`, null] as const),
    ...(block.kv_namespaces ?? []).map((entry) => [`kv ${entry.binding}`, null] as const),
    ...(block.r2_buckets ?? []).map((entry) => [`r2 ${entry.binding}`, entry.bucket_name] as const),
    ...(block.services ?? []).map((entry) => [`service ${entry.binding}`, entry.service] as const),
    ...(block.send_email ?? []).map((entry) => [`email ${entry.name}`, null] as const),
    ...(block.ratelimits ?? []).map((entry) => [`rate limit ${entry.name}`, [entry.namespace_id, entry.simple]] as const),
    ...(block.queues?.producers ?? []).map((entry) => [`producer ${entry.binding}`, entry.queue] as const),
    ...(block.queues?.consumers ?? []).map((entry) => [`consumer ${entry.queue}`, entry] as const),
    ...Object.keys(block.vars ?? {}).map((name) => [`var ${name}`, null] as const),
  ]);
}

function readConfigs() {
  // A folder without a wrangler.jsonc holds only local .dev.vars.
  const folders = readdirSync(workersRoot, { withFileTypes: true })
    .filter((entry) => entry.isDirectory() && existsSync(new URL(`${entry.name}/wrangler.jsonc`, workersRoot)));
  return folders.map((entry) => {
    const text = readFileSync(new URL(`${entry.name}/wrangler.jsonc`, workersRoot), 'utf8');
    const json: unknown = JSON.parse(text.split('\n').filter((line) => !line.trim().startsWith('//')).join('\n'));
    return { folder: entry.name, config: configSchema.parse(json) };
  });
}

describe('worker configs', () => {
  const configs = readConfigs();

  it('never sets APP_ENV at top level, and every deployable environment is production', () => {
    expect(configs.length).toBeGreaterThan(0);
    for (const { config } of configs) {
      expect(config.vars?.['APP_ENV']).toBeUndefined();
      for (const environment of Object.values(config.env ?? {})) expect(environment.vars?.['APP_ENV']).toBe('production');
    }
  });

  it.each([
    { folder: 'vault', main: '../../src/vault/vault-worker.ts' },
    { folder: 'pdf', main: '../../src/pdf-worker/pdf-worker.ts' },
    { folder: 'webhooks', main: '../../src/webhooks/webhooks-worker.ts' },
    { folder: 'deadlines', main: '../../src/deadlines/deadlines-worker.ts' },
  ])('gives the $folder Worker no route, no workers.dev or preview URL and no assets, in every environment', ({ folder, main }) => {
    const worker = configs.find((entry) => entry.folder === folder)?.config;
    expect(worker?.main).toBe(main);
    const environments = [worker, ...Object.values(worker?.env ?? {})];
    expect(environments.length).toBeGreaterThan(1);
    for (const environment of environments) {
      expect({ workers_dev: environment?.workers_dev, preview_urls: environment?.preview_urls, route: environment?.route, routes: environment?.routes })
        .toEqual({ workers_dev: false, preview_urls: false, route: undefined, routes: undefined });
    }
    expect(worker?.assets).toBeUndefined();
  });

  it('binds the vault, the pdf Worker and the auth Worker to the API Worker as services, and nothing else to the pdf Worker', () => {
    const api = configs.find(({ folder }) => folder === 'api')?.config;
    expect(api?.services).toEqual([{ binding: 'VAULT', service: 'pfp-vault' }, { binding: 'PDF', service: 'pfp-pdf' }, { binding: 'AUTH', service: 'pfp-auth' }]);
    const pdf = configs.find(({ folder }) => folder === 'pdf')?.config;
    expect([pdf?.name, pdf?.services, pdf?.vars]).toEqual(['pfp-pdf', undefined, undefined]);
  });

  const deployable = configs.filter(({ folder }) => folder !== 'intake-dev');

  it('gives every deployable Worker a production block under its own name, with no workers.dev or preview URL', () => {
    for (const { folder, config } of deployable) {
      const production = config.env?.['production'];
      expect(production?.name, folder).toBe(config.name);
      for (const environment of [config, production]) {
        expect([environment?.workers_dev, environment?.preview_urls], folder).toEqual([false, false]);
      }
    }
  });

  it('routes only the app, files and staff hosts, and only in production', () => {
    const routed = deployable.flatMap(({ folder, config }) => {
      expect([config.route, config.routes, config.env?.['production']?.route], folder).toEqual([undefined, undefined, undefined]);
      return (config.env?.['production']?.routes ?? []).map((route) => [folder, route.pattern, route.custom_domain]);
    });
    expect(routed).toEqual([
      ['api', 'app.paperfulpost.com', true],
      ['files', 'files.paperfulpost.com', true],
      ['staff', 'staff.paperfulpost.com', true],
    ]);
  });

  it('points production at the https origins', () => {
    const origins = Object.fromEntries(['APP_ORIGIN', 'FILES_ORIGIN', 'STAFF_ORIGIN'].map((name) => [
      name, [...new Set(deployable.flatMap(({ config }) => config.env?.['production']?.vars?.[name] ?? []))],
    ]));
    expect(origins).toEqual({
      APP_ORIGIN: ['https://app.paperfulpost.com'],
      FILES_ORIGIN: ['https://files.paperfulpost.com'],
      STAFF_ORIGIN: ['https://staff.paperfulpost.com'],
    });
  });

  // Environments inherit no bindings, so one added locally alone would be
  // missing at deploy.
  it('repeats every local binding in the production block, with the same target', () => {
    for (const { folder, config } of deployable) {
      const production = listBindings(config.env?.['production'] ?? {});
      for (const [binding, target] of listBindings(config)) {
        if (NAMES_SET_OUTSIDE_CONFIG.has(binding)) continue;
        expect(production.has(binding), `${folder}: ${binding}`).toBe(true);
        if (target !== null) expect(production.get(binding), `${folder}: ${binding}`).toEqual(target);
      }
    }
  });

  it('gives production resources a real or pending ID, never a local one or a DEV_ variable', () => {
    const localIDs = new Set(configs.flatMap(({ config }) => [...(config.hyperdrive ?? []), ...(config.kv_namespaces ?? [])]).map((entry) => entry.id));
    for (const { folder, config } of deployable) {
      const production = config.env?.['production'];
      for (const entry of [...(production?.hyperdrive ?? []), ...(production?.kv_namespaces ?? [])]) {
        expect(entry.id, folder).toMatch(/^(pending:[\w-]+|[\da-f]{32})$/u);
        expect(localIDs, folder).not.toContain(entry.id);
      }
      expect((production?.hyperdrive ?? []).filter((entry) => entry.localConnectionString !== undefined), folder).toEqual([]);
      expect(Object.keys(production?.vars ?? {}).filter((name) => name.startsWith('DEV_')), folder).toEqual([]);
    }
  });

  it('leaves no pending value for a resource workers/production-ids.json names', () => {
    const idsFile = new URL('production-ids.json', workersRoot);
    const named = existsSync(idsFile) ? Object.keys(z.record(z.string(), z.string()).parse(JSON.parse(readFileSync(idsFile, 'utf8')))) : [];
    const blocks = JSON.stringify(deployable.map(({ config }) => config.env));
    expect(named.filter((name) => blocks.includes(`"pending:${name}"`))).toEqual([]);
  });

  it('deploys every Worker with a production block once, each after the Workers it binds', () => {
    const deployOrder = z.array(z.string()).parse(JSON.parse(readFileSync(new URL('../../scripts/deploy-order.json', import.meta.url), 'utf8')));
    expect(deployOrder).toEqual(['vault', 'pdf', 'auth', 'webhooks', 'deadlines', 'files', 'staff', 'api']);
    expect(deployOrder.toSorted()).toEqual(configs.filter(({ config }) => config.env?.['production'] !== undefined).map(({ folder }) => folder).toSorted());
  });

  it('runs the deadlines Worker hourly and the API Worker\'s task sweep every minute, and keeps staff invocation logs, which record URLs, off', () => {
    const production = (name: string) => configs.find(({ folder }) => folder === name)?.config.env?.['production'];
    expect(production('deadlines')?.triggers).toEqual({ crons: ['0 * * * *'] });
    expect(production('api')?.triggers).toEqual({ crons: ['* * * * *'] });
    expect(production('staff')?.observability).toEqual({ enabled: true, logs: { invocation_logs: false } });
  });

  // Production deploys run from the owner's machine only, so CI holds no
  // production credential and never deploys.
  it('keeps production secrets and deploys out of the CI workflows', () => {
    const workflows = new URL('../../.github/workflows/', import.meta.url);
    const files = readdirSync(workflows);
    expect(files.length).toBeGreaterThan(0);
    for (const file of files) {
      expect(readFileSync(new URL(file, workflows), 'utf8'), file)
        .not.toMatch(/CLOUDFLARE_API_TOKEN|NEON_OWNER_URL|NEON_API_KEY|PFP_SMOKE_TEST_KEY|wrangler deploy[^\n]*--env[ =]production|deploy:production/u);
    }
  });

  it('binds each rate limit, in the api, files, staff or auth Worker, with the numbers in RATE_LIMIT_RULES', () => {
    const bound = ['api', 'files', 'staff', 'auth'].flatMap((name) => configs.find(({ folder }) => folder === name)?.config.ratelimits ?? [])
      .map((binding) => ({ name: binding.name, limit: binding.simple.limit, period: binding.simple.period }));
    expect(bound).toEqual(Object.values(RATE_LIMIT_RULES).map((rule) => ({ name: rule.name, limit: rule.limit, period: rule.period })));
  });

  it('keeps the files Worker to the files origin: no assets, no PDF Worker, and invocation logs off since they record the token', () => {
    const files = configs.find(({ folder }) => folder === 'files')?.config;
    expect(files?.main).toBe('../../src/files/files-worker.ts');
    expect(files?.assets).toBeUndefined();
    expect(files?.services).toEqual([{ binding: 'VAULT', service: 'pfp-vault' }]);
    expect(files?.observability).toEqual({ enabled: true, logs: { invocation_logs: false } });
    expect(files?.env?.['production']?.vars?.['APP_ORIGIN']).toBe('https://app.paperfulpost.com');
    for (const environment of [files, ...Object.values(files?.env ?? {})]) {
      expect([environment?.workers_dev, environment?.preview_urls]).toEqual([false, false]);
    }
  });

  // Crash retries are bounded and end in the dead-letter
  // queue, which the webhooks Worker consumes, so the paid operations per
  // event stay bounded and no delivery is stranded.
  it('retries a crashed webhooks message 5 times, then dead-letters it to a queue the webhooks Worker consumes', () => {
    const consumers = configs.find(({ folder }) => folder === 'webhooks')?.config.queues?.consumers ?? [];
    expect(consumers).toEqual([
      expect.objectContaining({ queue: WEBHOOK_QUEUE_NAME, max_retries: WEBHOOK_MAX_CRASH_RETRIES, dead_letter_queue: WEBHOOK_DEAD_LETTER_QUEUE_NAME }),
      expect.objectContaining({ queue: WEBHOOK_DEAD_LETTER_QUEUE_NAME, max_retries: WEBHOOK_DEAD_LETTER_MAX_RETRIES }),
    ]);
    expect(consumers[1]?.dead_letter_queue).toBeUndefined();
  });

  // The dev intake can never deploy. Its config has no environment
  // at all (so no env.production), no route or URL, connects only through
  // the local-only intake login, and serves only dist-intake/. No other
  // Worker's config names it, its role, its login or its assets.
  it('keeps the intake-dev Worker local: no environments, no route, its own login and assets, named by no other config', () => {
    const intake = configs.find(({ folder }) => folder === 'intake-dev')?.config;
    expect(intake?.main).toBe('../../src/intake/intake-dev-worker.ts');
    expect([intake?.env, intake?.route, intake?.routes, intake?.workers_dev, intake?.preview_urls]).toEqual([undefined, undefined, undefined, false, false]);
    expect(intake?.hyperdrive?.map((binding) => binding.localConnectionString)).toEqual(['postgres://pfp_intake_dev_login:local@localhost:5432/paperfulpost']);
    expect(intake?.assets?.directory).toBe('../../dist-intake');
    // Its own origin, local only: the one Origin and Host it answers.
    expect(intake?.vars).toEqual({ INTAKE_ORIGIN: 'http://localhost:8788' });
    for (const { folder } of configs.filter((entry) => entry.folder !== 'intake-dev')) {
      const text = readFileSync(new URL(`${folder}/wrangler.jsonc`, workersRoot), 'utf8');
      expect(text, folder).not.toMatch(/intake|dist-intake/u);
    }
  });

  // dependency-cruiser's dev-intake-never-deployed rule
  // covers every Worker that has a config, read from the configs, not a
  // list kept by hand.
  it('derives the deployable Worker entries of the dev intake rule from every config but the dev intake\'s', () => {
    const require = createRequire(import.meta.url);
    const helper: unknown = require('../../scripts/list-deployed-workers.cjs');
    const cruiser: unknown = require('../../.dependency-cruiser.cjs');
    const rule = z.object({ forbidden: z.array(z.object({ name: z.string(), from: z.object({ path: z.unknown().optional() }) })) }).parse(cruiser).forbidden
      .find((entry) => entry.name === 'dev-intake-never-deployed');
    if (typeof helper !== 'object' || helper === null || !('listDeployedWorkerPattern' in helper) || typeof helper.listDeployedWorkerPattern !== 'function') {
      throw new TypeError('scripts/list-deployed-workers.cjs exports listDeployedWorkerPattern');
    }
    const listWorkers = helper.listDeployedWorkerPattern as (workersRoot: string, repoRoot: string) => unknown;
    const listPattern = (workersRoot: string, repoRoot: string): string => z.string().parse(listWorkers(workersRoot, repoRoot));
    const repoRoot = new URL('../../', import.meta.url).pathname;
    expect(rule?.from.path).toBe(listPattern(new URL('../../workers/', import.meta.url).pathname, repoRoot));
    // A Worker added later is covered without editing the rule.
    const scratch = mkdtempSync(join(tmpdir(), 'pfp-workers-'));
    try {
      for (const [folder, main] of [['api', '../../src/api/api-worker.ts'], ['added', '../../src/added/added-worker.ts'], ['intake-dev', '../../src/intake/intake-dev-worker.ts']]) {
        mkdirSync(join(scratch, 'workers', folder ?? ''), { recursive: true });
        writeFileSync(join(scratch, 'workers', folder ?? '', 'wrangler.jsonc'), `// comment\n${JSON.stringify({ name: folder, main })}\n`);
      }
      mkdirSync(join(scratch, 'workers', 'unbuilt'));
      writeFileSync(join(scratch, 'workers', 'unbuilt', 'wrangler.jsonc'), JSON.stringify({ name: 'unbuilt' }));
      const pattern = new RegExp(listPattern(join(scratch, 'workers'), scratch), 'u');
      expect(['src/api/api-worker.ts', 'src/added/added-worker.ts', 'src/intake/intake-dev-worker.ts'].map((path) => pattern.test(path))).toEqual([true, true, false]);
    } finally {
      rmSync(scratch, { recursive: true, force: true });
    }
  });

  // pnpm manual points every Worker's database at the
  // manual run's own database, the one pnpm manual:wipe drops, so no
  // manual request is left in the database agents use.
  it('gives a manual run its own database for every Hyperdrive binding, and the wipe drops exactly that database', async () => {
    const helper = z.object({ MANUAL_DATABASE_NAME: z.literal('paperfulpost_manual'), listManualConnectionOverrides: z.unknown(), dropManualDatabase: z.unknown() })
      .parse(createRequire(import.meta.url)('../../scripts/manual-database.cjs'));
    const listOverrides = helper.listManualConnectionOverrides as (workersRoot: string) => unknown;
    const overrides = z.record(z.string(), z.string()).parse(listOverrides(new URL('../../workers/', import.meta.url).pathname));
    const bindings = configs.flatMap(({ config }) => config.hyperdrive ?? []);
    expect(bindings.length).toBeGreaterThan(3);
    expect(overrides).toEqual(Object.fromEntries(bindings.map((binding) => [
      `CLOUDFLARE_HYPERDRIVE_LOCAL_CONNECTION_STRING_${binding.binding}`, binding.localConnectionString.replace(/\/paperfulpost$/u, '/paperfulpost_manual'),
    ])));
    const sent: string[] = [];
    const dropDatabase = helper.dropManualDatabase as (client: { query: (text: string) => Promise<unknown> }) => Promise<void>;
    await dropDatabase({ query: async (text) => sent.push(text) });
    expect(sent).toEqual(['drop database if exists paperfulpost_manual with (force)']);
  });
});
