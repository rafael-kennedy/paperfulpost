// Breakage alarms for the Worker configs (plan 0002: the vault and pdf
// and webhooks Workers have no route; APP_ENV is set only by .dev.vars locally and env.production at
// deploy). The API Worker has no route before plan B. Unit 5p: the
// intake-dev Worker is local only (R4-1).
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import { RATE_LIMIT_RULES } from '@/rate-limits/rate-limits-contract';
import { WEBHOOK_DEAD_LETTER_MAX_RETRIES, WEBHOOK_DEAD_LETTER_QUEUE_NAME, WEBHOOK_MAX_CRASH_RETRIES, WEBHOOK_QUEUE_NAME } from '@/webhooks/webhooks-contract';

const configSchema = z.object({
  name: z.string(),
  main: z.string(),
  workers_dev: z.boolean().optional(),
  preview_urls: z.boolean().optional(),
  route: z.unknown().optional(),
  routes: z.unknown().optional(),
  assets: z.object({ directory: z.string() }).optional(),
  hyperdrive: z.array(z.object({ binding: z.string(), localConnectionString: z.string() })).optional(),
  observability: z.unknown().optional(),
  services: z.array(z.object({ binding: z.string(), service: z.string() })).optional(),
  ratelimits: z.array(z.object({ name: z.string(), simple: z.object({ limit: z.number(), period: z.number() }) })).optional(),
  vars: z.record(z.string(), z.string()).optional(),
  queues: z.object({
    producers: z.array(z.object({ binding: z.string(), queue: z.string() })).optional(),
    consumers: z.array(z.object({ queue: z.string(), max_retries: z.number().optional(), dead_letter_queue: z.string().optional() })).optional(),
  }).optional(),
  env: z.record(z.string(), z.object({
    vars: z.record(z.string(), z.string()).optional(),
    workers_dev: z.boolean().optional(),
    preview_urls: z.boolean().optional(),
    route: z.unknown().optional(),
    routes: z.unknown().optional(),
  })).optional(),
});

const workersRoot = new URL('../../workers/', import.meta.url);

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

  it('binds the vault and the pdf Worker to the API Worker as services, and nothing else to the pdf Worker', () => {
    const api = configs.find(({ folder }) => folder === 'api')?.config;
    expect(api?.services).toEqual([{ binding: 'VAULT', service: 'pfp-vault' }, { binding: 'PDF', service: 'pfp-pdf' }]);
    const pdf = configs.find(({ folder }) => folder === 'pdf')?.config;
    expect([pdf?.name, pdf?.services, pdf?.vars]).toEqual(['pfp-pdf', undefined, undefined]);
  });

  it('gives the API Worker no route or workers.dev URL before plan B, and https origins in production', () => {
    const api = configs.find(({ folder }) => folder === 'api')?.config;
    expect(api?.main).toBe('../../src/server/api-worker.ts');
    for (const environment of [api, ...Object.values(api?.env ?? {})]) {
      expect({ workers_dev: environment?.workers_dev, preview_urls: environment?.preview_urls, route: environment?.route, routes: environment?.routes })
        .toEqual({ workers_dev: false, preview_urls: false, route: undefined, routes: undefined });
    }
    const production = api?.env?.['production']?.vars ?? {};
    expect([production['APP_ORIGIN'], production['FILES_ORIGIN']]).toEqual(['https://app.paperfulpost.com', 'https://files.paperfulpost.com']);
  });

  it('binds each rate limit, in the api or files Worker, with the numbers in RATE_LIMIT_RULES', () => {
    const bound = ['api', 'files'].flatMap((name) => configs.find(({ folder }) => folder === name)?.config.ratelimits ?? [])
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

  // verify-17 V17-4: crash retries are bounded and end in the dead-letter
  // queue, which the webhooks Worker consumes, so the paid operations per
  // event stay within the plan's figure and no delivery is stranded.
  it('retries a crashed webhooks message 5 times, then dead-letters it to a queue the webhooks Worker consumes', () => {
    const consumers = configs.find(({ folder }) => folder === 'webhooks')?.config.queues?.consumers ?? [];
    expect(consumers).toEqual([
      expect.objectContaining({ queue: WEBHOOK_QUEUE_NAME, max_retries: WEBHOOK_MAX_CRASH_RETRIES, dead_letter_queue: WEBHOOK_DEAD_LETTER_QUEUE_NAME }),
      expect.objectContaining({ queue: WEBHOOK_DEAD_LETTER_QUEUE_NAME, max_retries: WEBHOOK_DEAD_LETTER_MAX_RETRIES }),
    ]);
    expect(consumers[1]?.dead_letter_queue).toBeUndefined();
  });

  // R4-1: the dev intake can never deploy. Its config has no environment
  // at all (so no env.production), no route or URL, connects only through
  // the local-only intake login, and serves only dist-intake/. No other
  // Worker's config names it, its role, its login or its assets.
  it('keeps the intake-dev Worker local: no environments, no route, its own login and assets, named by no other config', () => {
    const intake = configs.find(({ folder }) => folder === 'intake-dev')?.config;
    expect(intake?.main).toBe('../../src/intake/intake-dev-worker.ts');
    expect([intake?.env, intake?.route, intake?.routes, intake?.workers_dev, intake?.preview_urls]).toEqual([undefined, undefined, undefined, false, false]);
    expect(intake?.hyperdrive?.map((binding) => binding.localConnectionString)).toEqual(['postgres://pfp_intake_dev_login:local@localhost:5432/paperfulpost']);
    expect(intake?.assets?.directory).toBe('../../dist-intake');
    for (const { folder } of configs.filter((entry) => entry.folder !== 'intake-dev')) {
      const text = readFileSync(new URL(`${folder}/wrangler.jsonc`, workersRoot), 'utf8');
      expect(text, folder).not.toMatch(/intake|dist-intake/u);
    }
  });
});
