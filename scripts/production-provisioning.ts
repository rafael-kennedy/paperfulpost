// Node-only. Creates every production resource the Workers' production
// blocks name, once: the R2 bucket, KV namespaces, queues, the database
// with one login per Worker and its Hyperdrive config, and the admin
// login. Fills the pending placeholders from what it made. An existing
// resource is looked up, never made again, so a second run changes nothing.
import type { SQLRunner } from '@/database/apply-database';
import { readMailFromAddress } from '@/mail/mail-contract';
import type { CloudflareAPI } from './production-apis.ts';
import {
  listPendingValues, listProductionResources, readProductionIDs, readWorkerConfigs, writeProductionIDs, type ProductionResources,
} from './production-config.ts';
import {
  applyLoginSessionLimits, countAppliedMigrations, migrateProductionDatabase, provisionAdminLogin, provisionWorkerLogins, type Printer,
} from './production-database.ts';
import type { Asker } from './production-terminal.ts';

// R2 offers no US jurisdiction; the hint keeps the bucket in eastern North
// America.
export const DOCUMENTS_LOCATION_HINT = 'enam';
// Four days, the longest a webhook delivery may wait in its queue.
export const QUEUE_RETENTION_SECONDS = 4 * 24 * 60 * 60;

export type ProvisionDeps = {
  readonly cloudflare: CloudflareAPI;
  readonly runner: SQLRunner;
  readonly ownerURL: string;
  readonly workersRoot: URL;
  readonly ask: Asker;
  readonly print: Printer;
  readonly renewAdminURL: boolean;
};

async function provisionBuckets(deps: ProvisionDeps, buckets: readonly string[]): Promise<void> {
  const existing = new Set((await deps.cloudflare.listR2Buckets()).map((bucket) => bucket.name));
  for (const bucket of buckets.filter((name) => !existing.has(name))) {
    await deps.cloudflare.createR2Bucket(bucket, DOCUMENTS_LOCATION_HINT);
    deps.print(`Created R2 bucket ${bucket} (location hint ${DOCUMENTS_LOCATION_HINT}).`);
  }
}

async function provisionKVNamespaces(deps: ProvisionDeps, titles: readonly string[]): Promise<Record<string, string>> {
  const existing = await deps.cloudflare.listKVNamespaces();
  const resolved: Record<string, string> = {};
  for (const title of titles) {
    const found = existing.find((namespace) => namespace.title === title) ?? await deps.cloudflare.createKVNamespace(title);
    resolved[title] = found.id;
    deps.print(`KV namespace ${title}: ${found.id}`);
  }
  return resolved;
}

async function provisionQueues(deps: ProvisionDeps, queues: readonly string[]): Promise<void> {
  const existing = new Set((await deps.cloudflare.listQueues()).map((queue) => queue.queue_name));
  for (const name of queues.filter((queue) => !existing.has(queue))) {
    const queue = await deps.cloudflare.createQueue(name);
    await deps.cloudflare.setQueueRetention(queue.queue_id, QUEUE_RETENTION_SECONDS);
    deps.print(`Created queue ${name}.`);
  }
}

// The first run applies the whole schema to the empty database. Later
// migrations run only from the deploy, which takes a restore point first.
async function provisionDatabase(deps: ProvisionDeps): Promise<void> {
  if (await countAppliedMigrations(deps.runner) > 0) {
    deps.print('The database already has migrations; later ones run in pnpm deploy:production, after its restore point.');
    return;
  }
  await migrateProductionDatabase(deps.runner, deps.print);
}

// Checks for the values a person pastes in (public identifiers, not
// secrets). Anything not listed only has to be non-blank.
const VALUE_CHECKS: Readonly<Record<string, (value: string) => boolean>> = {
  TURNSTILE_SITE_KEY: (value) => /^0x[\w-]{8,}$/u.test(value),
  ACCESS_AUD: (value) => /^[A-Za-z0-9]{16,128}$/u.test(value),
  ACCESS_TEAM_ORIGIN: (value) => /^https:\/\/[a-z0-9-]+\.cloudflareaccess\.com$/u.test(value),
  MAIL_FROM_ADDRESS: (value) => {
    try {
      return readMailFromAddress(value) !== null;
    } catch {
      return false;
    }
  },
};

async function askValues(deps: ProvisionDeps, values: ProductionResources['values']): Promise<Record<string, string>> {
  const resolved: Record<string, string> = {};
  for (const { name, variable } of values) {
    const answer = await deps.ask({ text: `${variable} (${name}; see docs/runbooks/first-deploy.md, blank to leave pending): `, hidden: false });
    if (answer === '') continue;
    const check = VALUE_CHECKS[variable];
    if (check !== undefined && !check(answer)) {
      deps.print(`${variable} does not look right, so it stays pending; run again to enter it.`);
      continue;
    }
    resolved[name] = answer;
  }
  return resolved;
}

export async function provisionProduction(deps: ProvisionDeps): Promise<void> {
  const known = await readProductionIDs(deps.workersRoot);
  const unknown = (names: readonly string[]) => names.filter((name) => known[name] === undefined);
  const resources = listProductionResources(await readWorkerConfigs(deps.workersRoot));
  await provisionBuckets(deps, resources.buckets);
  const namespaces = await provisionKVNamespaces(deps, unknown(resources.kvNamespaces));
  await provisionQueues(deps, resources.queues);
  await provisionDatabase(deps);
  const logins = await provisionWorkerLogins(deps, unknown(resources.hyperdriveLogins));
  await provisionAdminLogin(deps, deps.renewAdminURL);
  await applyLoginSessionLimits(deps.runner);
  const values = await askValues(deps, resources.values.filter((value) => known[value.name] === undefined));
  await writeProductionIDs(deps.workersRoot, { ...namespaces, ...logins, ...values });
  const left = listPendingValues(await readWorkerConfigs(deps.workersRoot));
  deps.print(left.length === 0
    ? 'Every production block is filled. Commit workers/production-ids.json and workers/*/wrangler.jsonc through an agent.'
    : `Still pending: ${[...new Set(left.map((entry) => entry.name))].join(', ')}. Run again once you have them.`);
}
