// Production provisioning against a fake Cloudflare API and a database
// with no Worker logins yet. Breaks when a Hyperdrive config caches (row
// security settings live in one transaction), when a config's password is
// not the login's, when a password is printed, when a login lands outside
// its role or without its session limits, when a rerun makes anything
// again or shows the admin URL again, or when a pending placeholder is not
// filled from what was made.
import { cp, mkdtemp, readFile, readdir } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import type { PGlite } from '@electric-sql/pglite';
import { afterAll, beforeAll, describe, expect, inject, it } from 'vitest';
import { z } from 'zod';
import type { Fetcher } from '@scripts/production-apis';
import { createCloudflareAPI } from '@scripts/production-apis';
import { listPendingValues, readWorkerConfigs } from '@scripts/production-config';
import { computeSCRAMVerifier } from '@scripts/production-database';
import { provisionProduction } from '@scripts/production-provisioning';
import { decodeBase64 } from '@/crypto/crypto-contract';
import { createPGliteRunner, openSnapshot } from '@/test-utils/test-database';

const OWNER_URL = 'postgresql://neondb_owner:owner-password@ep-quiet-pond-a1b2c3-pooler.us-east-2.aws.neon.tech/neondb?sslmode=require';
const WORKER_LOGINS = ['pfp_app_login', 'pfp_auth_login', 'pfp_deadlines_login', 'pfp_provider_login', 'pfp_public_login', 'pfp_purge_login', 'pfp_queue_webhooks_login', 'pfp_staff_login'];
const MAIL_FROM = JSON.stringify({ name: 'Paperful Post', line1: 'PO Box 100', city: 'Berea', state: 'KY', postal_code: '40403' });

type Call = { readonly method: string; readonly path: string; readonly body: Record<string, unknown> | null };

const bodySchema = z.record(z.string(), z.unknown()).nullable();

// The parts of the Cloudflare API provisioning uses, in memory.
function createFakeCloudflare() {
  const calls: Call[] = [];
  const state = { buckets: [] as string[], kv: [] as { id: string; title: string }[], queues: [] as { queue_id: string; queue_name: string }[], hyperdrive: [] as { id: string; name: string; body: Record<string, unknown> }[] };
  let counter = 0;
  const nextID = () => (counter += 1).toString(16).padStart(32, '0');
  const answer = (result: unknown) => Response.json({ success: true, errors: [], result });
  const fetcher: Fetcher = async (url, init) => {
    const path = new URL(url).pathname.replace(/^\/client\/v4\/accounts\/acct-test/u, '');
    const body = bodySchema.parse(init.body === undefined ? null : JSON.parse(z.string().parse(init.body)));
    const method = init.method ?? 'GET';
    calls.push({ method, path, body });
    const route = `${method} ${path.replace(/\/[\da-f]{32}$/u, '/:id')}`;
    switch (route) {
      case 'GET /r2/buckets': return answer({ buckets: state.buckets.map((name) => ({ name })) });
      case 'POST /r2/buckets': state.buckets.push(z.string().parse(body?.['name'])); return answer({});
      case 'GET /storage/kv/namespaces': return answer(state.kv);
      case 'POST /storage/kv/namespaces': { const namespace = { id: nextID(), title: z.string().parse(body?.['title']) }; state.kv.push(namespace); return answer(namespace); }
      case 'GET /queues': return answer(state.queues);
      case 'POST /queues': { const queue = { queue_id: nextID(), queue_name: z.string().parse(body?.['queue_name']) }; state.queues.push(queue); return answer(queue); }
      case 'PATCH /queues/:id': return answer({});
      case 'GET /hyperdrive/configs': return answer(state.hyperdrive.map(({ id, name, body: config }) => ({ id, name, caching: config['caching'] })));
      case 'POST /hyperdrive/configs': { const config = { id: nextID(), name: z.string().parse(body?.['name']), body: body ?? {} }; state.hyperdrive.push(config); return answer(config); }
      default: return Response.json({ success: false, errors: [{ code: 7003, message: `no fake for ${route}` }], result: null }, { status: 404 });
    }
  };
  return { cloudflare: createCloudflareAPI({ accountID: 'acct-test', token: 'token-test', fetcher }), calls, state };
}

async function copyWorkerConfigs(): Promise<URL> {
  const root = await mkdtemp(join(tmpdir(), 'pfp-provision-'));
  const source = new URL('../../workers/', import.meta.url);
  for (const entry of await readdir(source, { withFileTypes: true })) {
    if (!entry.isDirectory()) continue;
    await cp(new URL(`${entry.name}/wrangler.jsonc`, source), join(root, entry.name, 'wrangler.jsonc')).catch(() => undefined);
  }
  return pathToFileURL(`${root}/`);
}

describe('provisionProduction', () => {
  let pg: PGlite;
  beforeAll(async () => {
    pg = await openSnapshot(inject('testDatabaseSnapshot'));
    // Production has none of the local logins.
    for (const login of [...WORKER_LOGINS, 'pfp_admin_dev_login']) await pg.exec(`drop role if exists ${login}`);
  });
  afterAll(async () => {
    await pg.close();
  });

  it('makes every resource once, with one cache-free Hyperdrive config per Worker login holding that login\'s password, and changes nothing on a rerun', async () => {
    const fake = createFakeCloudflare();
    const workersRoot = await copyWorkerConfigs();
    const printed: string[] = [];
    const run = async () => provisionProduction({
      cloudflare: fake.cloudflare, runner: createPGliteRunner(pg), ownerURL: OWNER_URL, workersRoot, renewAdminURL: false,
      ask: async ({ text }) => (text.startsWith('MAIL_FROM_ADDRESS') ? MAIL_FROM : ''),
      print: (line) => printed.push(line),
    });
    await run();

    expect(fake.calls.filter((call) => call.method === 'POST' && call.path === '/r2/buckets').map((call) => call.body)).toEqual([{ name: 'pfp-documents', locationHint: 'enam' }]);
    expect(fake.state.kv.map((namespace) => namespace.title).sort()).toEqual(['pfp-deadlines', 'pfp-ops-alerts', 'pfp-outbox-state']);
    expect(fake.state.queues.map((queue) => queue.queue_name).sort()).toEqual(['pfp-tasks', 'pfp-tasks-dlq', 'pfp-webhooks', 'pfp-webhooks-dlq']);
    expect(fake.calls.filter((call) => call.method === 'PATCH' && call.path.startsWith('/queues/')).map((call) => call.body))
      .toEqual(Array.from({ length: 4 }, () => ({ settings: { message_retention_period: 345600 } })));

    expect(fake.state.hyperdrive.map((config) => config.name).sort()).toEqual(WORKER_LOGINS);
    for (const config of fake.state.hyperdrive) {
      const origin = z.object({ scheme: z.string(), host: z.string(), port: z.number(), database: z.string(), user: z.string(), password: z.string() }).parse(config.body['origin']);
      expect([origin.scheme, origin.host, origin.port, origin.database, origin.user, config.body['caching']])
        .toEqual(['postgresql', 'ep-quiet-pond-a1b2c3.us-east-2.aws.neon.tech', 5432, 'neondb', config.name, { disabled: true }]);
      const stored = (await pg.query<{ rolpassword: string }>('select rolpassword from pg_authid where rolname = $1', [config.name])).rows[0]?.rolpassword ?? '';
      const [, iterations = '', salt = ''] = /^SCRAM-SHA-256\$(\d+):([^$]+)\$/u.exec(stored) ?? [];
      expect(computeSCRAMVerifier(origin.password, decodeBase64(salt), Number(iterations)), config.name).toBe(stored);
      expect(printed.join('\n'), config.name).not.toContain(origin.password);
    }

    const memberships = await pg.query<{ login: string; role: string; timeout: string | null }>(`
      select member.rolname as login, role.rolname as role,
        (select array_to_string(setconfig, ',') from pg_db_role_setting where setrole = member.oid) as timeout
      from pg_auth_members link join pg_roles member on member.oid = link.member join pg_roles role on role.oid = link.roleid
      where member.rolname like 'pfp\\_%\\_login' order by 1`);
    expect(memberships.rows.map((row) => [row.login, row.role, row.timeout])).toEqual([
      ...[...WORKER_LOGINS, 'pfp_admin_login'].sort().map((login) => [login, login.replace(/_login$/u, ''), 'statement_timeout=30s,idle_in_transaction_session_timeout=30s']),
    ]);
    const adminURL = printed.join('\n').match(/postgresql:\/\/pfp_admin_login:[^@]+@ep-quiet-pond-a1b2c3\.us-east-2\.aws\.neon\.tech:5432\/neondb\?sslmode=require/gu);
    expect(adminURL).toHaveLength(1);

    const configs = await readWorkerConfigs(workersRoot);
    expect([...new Set(listPendingValues(configs).map((entry) => entry.name))].sort())
      .toEqual(['pfp-staff-access-aud', 'pfp-staff-access-team-origin', 'pfp-turnstile-site-key']);
    expect(configs.find((config) => config.folder === 'api')?.production?.vars['MAIL_FROM_ADDRESS']).toBe(MAIL_FROM);
    const ids = z.record(z.string(), z.string()).parse(JSON.parse(await readFile(new URL('production-ids.json', workersRoot), 'utf8')));
    expect(configs.find((config) => config.folder === 'deadlines')?.production?.hyperdrive.map((config) => config.id))
      .toEqual([ids['pfp_deadlines_login'], ids['pfp_purge_login']]);

    const callsBefore = fake.calls.length;
    const printedBefore = printed.length;
    await run();
    expect(fake.calls.slice(callsBefore).filter((call) => call.method !== 'GET')).toEqual([]);
    expect(printed.slice(printedBefore).join('\n')).not.toContain('postgresql://');
    expect(JSON.parse(await readFile(new URL('production-ids.json', workersRoot), 'utf8'))).toEqual(ids);
  });
});
