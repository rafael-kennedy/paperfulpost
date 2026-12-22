// Breakage alarms for the staff host's front door: a request without a
// valid Access JWT is refused before any database call (Access bypass), a
// valid one signs in through the database (bind, one sign-in event,
// refusal audited), the key cache follows a rotation without letting
// made-up key IDs drive fetches, and the local dev identity never runs
// outside APP_ENV local.
import { drizzle } from 'drizzle-orm/pglite';
import { describe, expect, it } from 'vitest';
import { MINUTE } from '@/clock/clock-contract';
import { encodeBase64URL } from '@/crypto/crypto-contract';
import { createMemoryRateLimiter } from '@/rate-limits/rate-limits-contract';
import { createRng } from '@/seed/create-rng';
import { insertGeneratedRow } from '@/seed/insert-generated-row';
import { createStaffApp } from '@/staff/create-staff-app';
import { ALERT_STAFF_ADMIN_BOUND } from '@/ops-alerts/ops-alerts-shared';
import { generateStaff } from '@/staff/generate-staff';
import { generateStaffRole } from '@/staff/generate-staff-role';
import { readStaffDeps } from '@/staff/read-staff-deps';
import { staffRolesTable, staffTable } from '@/staff/staff-schema';
import { createAccessKeyStore } from '@/staff/verify-access-jwt';
import { useTestApp } from '@/test-utils/setup-app';

const app = useTestApp();

const STAFF_ORIGIN = 'https://staff.paperfulpost.test';
const TEAM_ORIGIN = 'https://pfp-test.cloudflareaccess.com';
const CERTS_URL = `${TEAM_ORIGIN}/cdn-cgi/access/certs`;
const AUDIENCE = 'a'.repeat(64);
const RSA_ALGORITHM = { name: 'RSASSA-PKCS1-v1_5', modulusLength: 2048, publicExponent: new Uint8Array([1, 0, 1]), hash: 'SHA-256' } as const;

const teamKey = await crypto.subtle.generateKey(RSA_ALGORITHM, true, ['sign', 'verify']);
const strangerKey = await crypto.subtle.generateKey(RSA_ALGORITHM, true, ['sign', 'verify']);

async function publishKeys(keys: readonly { kid: string; pair: CryptoKeyPair }[]): Promise<string> {
  const jwks = await Promise.all(keys.map(async ({ kid, pair }) => ({ ...(await crypto.subtle.exportKey('jwk', pair.publicKey)), kid })));
  return JSON.stringify({ keys: jwks });
}

function encodeJSONPart(value: unknown): string {
  return encodeBase64URL(new TextEncoder().encode(JSON.stringify(value)));
}

type TokenOptions = { readonly claims?: Record<string, unknown>; readonly kid?: string; readonly alg?: string; readonly key?: CryptoKeyPair };

async function signAccessJWT(options: TokenOptions = {}): Promise<string> {
  const now = Math.floor(app.clock.now().getTime() / 1000);
  const header = encodeJSONPart({ alg: options.alg ?? 'RS256', kid: options.kid ?? 'k1', typ: 'JWT' });
  const claims = encodeJSONPart({
    aud: [AUDIENCE], iss: TEAM_ORIGIN, sub: '5d1f0000-0000-4000-8000-000000000001', email: 'desk@example.com',
    iat: now, nbf: now, exp: now + 3600, type: 'app', ...options.claims,
  });
  const signature = await crypto.subtle.sign(RSA_ALGORITHM, (options.key ?? teamKey).privateKey, new TextEncoder().encode(`${header}.${claims}`));
  return `${header}.${claims}.${encodeBase64URL(new Uint8Array(signature))}`;
}

// The staff app over the test database; its database counts the queries
// it sends, so a refusal can be shown to have sent none.
const PAGE = '<!doctype html><title>staff</title>';

function createTestStaffApp(page: string = PAGE) {
  const queries = { count: 0 };
  const database = drizzle({ client: app.pg, logger: { logQuery: () => { queries.count += 1; } } });
  const keys = createAccessKeyStore({ fetcher: app.fetcher.fetch, clock: app.clock });
  const alerts: unknown[] = [];
  const staffApp = createStaffApp({
    resolveDeps: () => ({
      origin: STAFF_ORIGIN, database, clock: app.clock, rateLimiter: createMemoryRateLimiter(() => app.clock.now()),
      identity: { kind: 'access', settings: { audience: AUDIENCE, teamOrigin: TEAM_ORIGIN }, keys },
      assets: async () => new Response(page, { headers: { 'content-type': 'text/html' } }),
      alertOperator: async (code, ids) => alerts.push([code, ids]),
      ...app.staffIntakeDeps,
    }),
  });
  const request = async (token: string | null, init: { method?: string; body?: string; headers?: Record<string, string>; path?: string } = {}) => staffApp.request(`${STAFF_ORIGIN}${init.path ?? '/staff-api/me'}`, {
    ...init, headers: { ...(token === null ? {} : { 'Cf-Access-Jwt-Assertion': token }), ...init.headers },
  });
  return { request, queries, alerts };
}

async function grantDesk(role: 'receiver' | 'admin' = 'receiver'): Promise<string> {
  const rng = createRng(11);
  const staff = generateStaff({ email: 'desk@example.com' }, rng);
  await insertGeneratedRow(app.sql, staffTable, staff);
  await insertGeneratedRow(app.sql, staffRolesTable, generateStaffRole({ staffID: staff.id, role }, rng));
  return staff.id;
}

async function listAuditActions(): Promise<string[]> {
  return (await app.sql<{ action: string }>('select action from audit_events order by at, action')).map((row) => row.action);
}

describe('staff host', () => {
  it('refuses a missing, malformed, misaddressed, expired or foreign-signed JWT with 403 before any database call', async () => {
    app.fetcher.handlers.set(CERTS_URL, async () => new Response(await publishKeys([{ kid: 'k1', pair: teamKey }])));
    const staff = createTestStaffApp();
    const now = Math.floor(app.clock.now().getTime() / 1000);
    const [headerPart = '', , signaturePart = ''] = (await signAccessJWT()).split('.');
    const refused = [
      null,
      'not-a-jwt',
      await signAccessJWT({ claims: { aud: ['b'.repeat(64)] } }),
      await signAccessJWT({ claims: { iss: 'https://other-team.cloudflareaccess.com' } }),
      await signAccessJWT({ claims: { exp: now - 1 } }),
      await signAccessJWT({ claims: { nbf: now + 3600 } }),
      await signAccessJWT({ kid: 'k9', key: strangerKey }),
      await signAccessJWT({ key: strangerKey }),
      await signAccessJWT({ alg: 'HS256' }),
      // A changed claim under the original signature.
      `${headerPart}.${encodeJSONPart({ aud: [AUDIENCE], iss: TEAM_ORIGIN, sub: 'x', email: 'desk@example.com', iat: now, exp: now + 60 })}.${signaturePart}`,
    ];
    for (const token of refused) {
      const response = await staff.request(token);
      expect([String(token).slice(0, 40), response.status, await response.json()]).toEqual([String(token).slice(0, 40), 403, { error: 'ERR_STAFF_ACCESS_REFUSED' }]);
    }
    expect(staff.queries.count).toBe(0);
    expect(await listAuditActions()).toEqual([]);
  });

  it('binds a granted email at the first sign-in, records one sign-in per login, and refuses and audits another identity with that email', async () => {
    app.fetcher.handlers.set(CERTS_URL, async () => new Response(await publishKeys([{ kid: 'k1', pair: teamKey }])));
    const staffID = await grantDesk();
    const staff = createTestStaffApp();
    const token = await signAccessJWT();
    const first = await staff.request(token);
    expect([first.status, await first.json()]).toEqual([200, { staff_id: staffID, email: 'desk@example.com', roles: ['receiver'] }]);
    expect(first.headers.get('content-security-policy')).toContain("frame-ancestors 'none'");
    expect((await staff.request(token)).status).toBe(200);
    expect(await listAuditActions()).toEqual(['AUDIT_STAFF_SIGNED_IN', 'AUDIT_STAFF_SUBJECT_BOUND']);

    const other = await staff.request(await signAccessJWT({ claims: { sub: '5d1f0000-0000-4000-8000-000000000002' } }));
    expect(other.status).toBe(403);
    expect((await listAuditActions()).filter((action) => action === 'AUDIT_STAFF_ACCESS_REFUSED')).toHaveLength(1);
    expect(staff.alerts).toEqual([]);
    // Only the granted email's own login signed in.
    expect(await app.sql('select access_subject from staff')).toEqual([{ access_subject: '5d1f0000-0000-4000-8000-000000000001' }]);
  });

  it('alerts the operator once when an admin row is bound, and for no other role', async () => {
    app.fetcher.handlers.set(CERTS_URL, async () => new Response(await publishKeys([{ kid: 'k1', pair: teamKey }])));
    const staffID = await grantDesk('admin');
    const staff = createTestStaffApp();
    const token = await signAccessJWT();
    await staff.request(token);
    await staff.request(token);
    expect(staff.alerts).toEqual([[ALERT_STAFF_ADMIN_BOUND, { staffID }]]);
  });

  // The renderer's frame has an opaque origin, which sends no Access
  // cookie: its script must be inline, allowed by hash and nothing else.
  it('serves the scan renderer sandboxed, with no network and only its own inline script', async () => {
    app.fetcher.handlers.set(CERTS_URL, async () => new Response(await publishKeys([{ kid: 'k1', pair: teamKey }])));
    await grantDesk();
    const staff = createTestStaffApp('<!doctype html><body><script type="module">start();</script></body>');
    const response = await staff.request(await signAccessJWT(), { path: '/intake/renderer' });
    const policy = response.headers.get('content-security-policy') ?? '';
    const hash = btoa(String.fromCharCode(...new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode('start();')))));
    expect(response.status).toBe(200);
    expect(policy.split('; ')).toEqual(expect.arrayContaining(['sandbox allow-scripts', `script-src 'sha256-${hash}' 'wasm-unsafe-eval'`, "connect-src 'none'"]));
    expect((await staff.request(null, { path: '/intake/renderer' })).status).toBe(403);
  });

  // The check screens fetch a document from the files origin and nowhere
  // else off the staff host.
  it('lets the console connect to itself and the files origin only', async () => {
    app.fetcher.handlers.set(CERTS_URL, async () => new Response(await publishKeys([{ kid: 'k1', pair: teamKey }])));
    await grantDesk();
    const response = await createTestStaffApp().request(await signAccessJWT(), { path: '/' });
    expect(response.headers.get('content-security-policy')?.split('; ')).toContain(`connect-src 'self' ${new URL(app.staffIntakeDeps.filesOrigin).origin}`);
  });

  it('takes a POST only from its own origin', async () => {
    app.fetcher.handlers.set(CERTS_URL, async () => new Response(await publishKeys([{ kid: 'k1', pair: teamKey }])));
    await grantDesk();
    const staff = createTestStaffApp();
    const response = await staff.request(await signAccessJWT(), { method: 'POST', body: '{}', headers: { 'content-type': 'application/json', origin: 'https://evil.example' } });
    expect([response.status, await response.json()]).toEqual([403, { error: 'ERR_CSRF_REJECTED' }]);
  });

  it('picks up a rotated key, and fetches the keys at most once a minute for unknown key IDs', async () => {
    let published = [{ kid: 'k1', pair: teamKey }];
    app.fetcher.handlers.set(CERTS_URL, async () => new Response(await publishKeys(published)));
    await grantDesk();
    const staff = createTestStaffApp();
    expect((await staff.request(await signAccessJWT())).status).toBe(200);
    app.clock.advance(2 * MINUTE);
    published = [{ kid: 'k1', pair: teamKey }, { kid: 'k2', pair: strangerKey }];
    expect((await staff.request(await signAccessJWT({ kid: 'k2', key: strangerKey }))).status).toBe(200);
    for (const kid of ['k7', 'k8', 'k9']) expect((await staff.request(await signAccessJWT({ kid, key: strangerKey }))).status).toBe(403);
    expect(app.fetcher.requests.filter((request) => request.url === CERTS_URL)).toHaveLength(2);
  });
});

describe('staff Worker config', () => {
  const env = {
    STAFF_ORIGIN: 'http://localhost:8792',
    DB_STAFF: { connectionString: 'postgres://pfp_staff_login:local@localhost:5432/paperfulpost' },
    ASSETS: { fetch: async () => new Response('') },
    RL_STAFF_CONNECTION: { limit: async () => ({ success: true }) },
    OPS_ALERTS: { get: async () => null, put: async () => {} },
    DEV_MAILBOX_ORIGIN: 'http://localhost:8790',
    OPERATOR_ALERT_EMAIL: 'operator@example.com',
    EMAIL: { send: async () => {} },
    VAULT: { fetch: async () => new Response('') },
    PDF: { fetch: async () => new Response('') },
    DOCUMENTS: { get: async () => null, put: async () => {}, delete: async () => {} },
    WEBHOOK_QUEUE: { sendBatch: async () => {} },
    OUTBOX_STATE: { get: async () => null, put: async () => {} },
    DEADLINES: { get: async () => null, put: async () => {} },
    FILES_ORIGIN: 'http://localhost:8789',
    PAGE_CODE_PEPPER: `local-page-code-pepper-${'0'.repeat(16)}`,
    STAFF_FILES_LINK_KEY: `local-staff-files-link-key-${'0'.repeat(16)}`,
    API_KEY_PEPPER: `local-api-key-pepper-${'0'.repeat(16)}`,
  };
  it('uses DEV_STAFF_EMAIL only under APP_ENV local, and refuses to run with it anywhere else', async () => {
    const keys = { keys: createAccessKeyStore({ fetcher: app.fetcher.fetch, clock: app.clock }), decodeQR: app.staffIntakeDeps.decodeQR };
    const closers: (() => Promise<void>)[] = [];
    const local = readStaffDeps({ ...env, APP_ENV: 'local', DEV_STAFF_EMAIL: 'dev@example.com' }, keys, (close) => closers.push(close));
    expect(local.identity).toEqual({ kind: 'local_dev', email: 'dev@example.com' });
    for (const appEnv of ['production', 'test']) {
      expect(() => readStaffDeps({ ...env, APP_ENV: appEnv, DEV_STAFF_EMAIL: 'dev@example.com', ACCESS_AUD: AUDIENCE, ACCESS_TEAM_ORIGIN: TEAM_ORIGIN }, keys, (close) => closers.push(close)))
        .toThrow('ERR_CONFIG_INVALID');
    }
    // Deployed without it, the Access settings are required, and a team
    // origin off the Access host is refused.
    expect(() => readStaffDeps({ ...env, APP_ENV: 'production', ACCESS_AUD: AUDIENCE }, keys, (close) => closers.push(close))).toThrow('ERR_CONFIG_INVALID');
    expect(() => readStaffDeps({ ...env, APP_ENV: 'production', ACCESS_AUD: AUDIENCE, ACCESS_TEAM_ORIGIN: 'https://pfp-test.example.com' }, keys, (close) => closers.push(close)))
      .toThrow('ERR_CONFIG_INVALID');
    await Promise.all(closers.map(async (close) => close()));
  });
});
