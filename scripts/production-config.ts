// Node-only. Reads the Workers' production blocks for the production
// scripts: what to provision, what is still pending, what each Worker
// binds, and the deploy order. Writes resolved IDs back into the configs.
import { existsSync } from 'node:fs';
import { readFile, readdir, writeFile } from 'node:fs/promises';
import { z } from 'zod';

export const PENDING_PREFIX = 'pending:';

const productionSchema = z.object({
  hyperdrive: z.array(z.object({ binding: z.string(), id: z.string() })).default([]),
  kv_namespaces: z.array(z.object({ binding: z.string(), id: z.string() })).default([]),
  r2_buckets: z.array(z.object({ binding: z.string(), bucket_name: z.string() })).default([]),
  services: z.array(z.object({ binding: z.string(), service: z.string() })).default([]),
  queues: z.object({
    producers: z.array(z.object({ queue: z.string() })).default([]),
    consumers: z.array(z.object({ queue: z.string(), dead_letter_queue: z.string().optional() })).default([]),
  }).default({ producers: [], consumers: [] }),
  vars: z.record(z.string(), z.string()).default({}),
});

const configSchema = z.object({
  name: z.string(),
  main: z.string().optional(),
  env: z.object({ production: productionSchema.optional() }).optional(),
});

export type WorkerConfig = {
  readonly folder: string;
  readonly name: string;
  readonly main: string | null;
  readonly production: z.infer<typeof productionSchema> | null;
};

// wrangler.jsonc here holds whole-line comments only.
function parseJSONC(text: string): unknown {
  return JSON.parse(text.split('\n').filter((line) => !line.trim().startsWith('//')).join('\n'));
}

export async function readWorkerConfigs(workersRoot: URL): Promise<WorkerConfig[]> {
  const folders = (await readdir(workersRoot, { withFileTypes: true }))
    .filter((entry) => entry.isDirectory() && existsSync(new URL(`${entry.name}/wrangler.jsonc`, workersRoot)))
    .map((entry) => entry.name)
    .sort();
  return Promise.all(folders.map(async (folder) => {
    const config = configSchema.parse(parseJSONC(await readFile(new URL(`${folder}/wrangler.jsonc`, workersRoot), 'utf8')));
    return { folder, name: config.name, main: config.main ?? null, production: config.env?.production ?? null };
  }));
}

export async function readDeployOrder(scriptsRoot: URL): Promise<string[]> {
  return z.array(z.string()).parse(JSON.parse(await readFile(new URL('deploy-order.json', scriptsRoot), 'utf8')));
}

function pendingName(value: string): string | null {
  return value.startsWith(PENDING_PREFIX) ? value.slice(PENDING_PREFIX.length) : null;
}

function uniqueSorted(values: readonly string[]): string[] {
  return [...new Set(values)].sort();
}

// What the production blocks need created, by kind. Hyperdrive configs and
// KV namespaces are named by their pending placeholder; buckets and queues
// are bound by name, so they are listed whatever their state.
export type ProductionResources = {
  readonly buckets: readonly string[];
  readonly queues: readonly string[];
  readonly kvNamespaces: readonly string[];
  readonly hyperdriveLogins: readonly string[];
  // Pending vars: placeholder name and the var it fills.
  readonly values: readonly { readonly name: string; readonly variable: string }[];
};

export function listProductionResources(configs: readonly WorkerConfig[]): ProductionResources {
  const blocks = configs.flatMap((config) => (config.production === null ? [] : [config.production]));
  const pending = (ids: readonly string[]) => uniqueSorted(ids.flatMap((id) => pendingName(id) ?? []));
  const values = blocks.flatMap((block) => Object.entries(block.vars).flatMap(([variable, value]) => {
    const name = pendingName(value);
    return name === null ? [] : [{ name, variable }];
  }));
  return {
    buckets: uniqueSorted(blocks.flatMap((block) => block.r2_buckets.map((bucket) => bucket.bucket_name))),
    queues: uniqueSorted(blocks.flatMap((block) => [
      ...block.queues.producers.map((producer) => producer.queue),
      ...block.queues.consumers.flatMap((consumer) => [consumer.queue, ...(consumer.dead_letter_queue === undefined ? [] : [consumer.dead_letter_queue])]),
    ])),
    kvNamespaces: pending(blocks.flatMap((block) => block.kv_namespaces.map((namespace) => namespace.id))),
    hyperdriveLogins: pending(blocks.flatMap((block) => block.hyperdrive.map((config) => config.id))),
    values: [...new Map(values.map((value) => [value.name, value])).values()].sort((a, b) => a.name.localeCompare(b.name)),
  };
}

// Every pending placeholder left in a production block, with its Worker.
export function listPendingValues(configs: readonly WorkerConfig[]): { readonly folder: string; readonly name: string }[] {
  return configs.flatMap((config) => {
    const text = JSON.stringify(config.production ?? {});
    return [...text.matchAll(/"pending:([^"]+)"/gu)].map((match) => ({ folder: config.folder, name: match[1] ?? '' }));
  });
}

const productionIDsSchema = z.record(z.string(), z.string());

export async function readProductionIDs(workersRoot: URL): Promise<Record<string, string>> {
  const file = new URL('production-ids.json', workersRoot);
  if (!existsSync(file)) return {};
  return productionIDsSchema.parse(JSON.parse(await readFile(file, 'utf8')));
}

// Records resolved IDs in workers/production-ids.json and swaps each
// "pending:<name>" in the configs for its value. Nothing in either file is
// a secret, so both are committed.
export async function writeProductionIDs(workersRoot: URL, resolved: Readonly<Record<string, string>>): Promise<void> {
  const merged = { ...(await readProductionIDs(workersRoot)), ...resolved };
  const sorted = Object.fromEntries(Object.entries(merged).sort(([a], [b]) => a.localeCompare(b)));
  await writeFile(new URL('production-ids.json', workersRoot), `${JSON.stringify(sorted, null, 2)}\n`);
  for (const config of await readWorkerConfigs(workersRoot)) {
    const file = new URL(`${config.folder}/wrangler.jsonc`, workersRoot);
    const text = await readFile(file, 'utf8');
    const filled = Object.entries(merged).reduce((current, [name, value]) => current.replaceAll(`"${PENDING_PREFIX}${name}"`, JSON.stringify(value)), text);
    if (filled !== text) await writeFile(file, filled);
  }
}
