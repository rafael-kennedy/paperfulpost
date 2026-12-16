// Breakage alarms for the Worker configs (plan 0002: the vault Worker has
// no route; APP_ENV is set only by .dev.vars locally and env.production at
// deploy). Unit 2 adds the API Worker's checks, unit 5p the intake-dev one.
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { z } from 'zod';

const configSchema = z.object({
  name: z.string(),
  main: z.string(),
  workers_dev: z.boolean().optional(),
  preview_urls: z.boolean().optional(),
  route: z.unknown().optional(),
  routes: z.unknown().optional(),
  assets: z.unknown().optional(),
  vars: z.record(z.string(), z.string()).optional(),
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
  // A folder without a wrangler.jsonc holds only local .dev.vars (the api
  // Worker's, until unit 2 adds its config).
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

  it('gives the vault no route, no workers.dev or preview URL and no assets, in every environment', () => {
    const vault = configs.find(({ folder }) => folder === 'vault')?.config;
    expect(vault?.main).toBe('../../src/vault/vault-worker.ts');
    const environments = [vault, ...Object.values(vault?.env ?? {})];
    expect(environments.length).toBeGreaterThan(1);
    for (const environment of environments) {
      expect({ workers_dev: environment?.workers_dev, preview_urls: environment?.preview_urls, route: environment?.route, routes: environment?.routes })
        .toEqual({ workers_dev: false, preview_urls: false, route: undefined, routes: undefined });
    }
    expect(vault?.assets).toBeUndefined();
  });
});
