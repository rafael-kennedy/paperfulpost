// The integration harness (testing.md): a real database with every role,
// policy and function, the real vault and pdf apps, the API app
// with the signer routes, the files app, the staff app with the intake,
// and the webhooks
// Worker's queue consumer and sweeper over a timed queue and an
// in-memory KV.
import { afterAll, beforeAll, beforeEach, inject } from 'vitest';
import type { PGlite } from '@electric-sql/pglite';
import { drizzle } from 'drizzle-orm/pglite';
import { createMemoryBlobStore } from '@/blobs/blobs-contract';
import { createTestClock } from '@/clock/clock-contract';
import { computeHMAC, encodeBase64URL } from '@/crypto/crypto-contract';
import { runInTransaction, type AppDatabase, type AppTransaction, type DBRole } from '@/database/database-contract';
import { createMemoryRateLimiter } from '@/rate-limits/rate-limits-contract';
import type { ScenarioDeps } from '@/seed/scenarios/scenario-builders';
import { createAPIApp } from '@/api/create-api-app';
import type { APIDeps } from '@/api-kit/api-context';
import type { ImbSettings } from '@/postal/postal-contract';
import { createAuthApp } from '@/auth/create-auth-app';
import { fakeBotCheck } from '@/bot-check/bot-check-contract';
import { createCapturingEmailProvider } from '@/email/email-contract';
import type { AlertCode } from '@/ops-alerts/ops-alerts-shared';
import { createFilesApp } from '@/files/create-files-app';
import { createPDFApp } from '@/pdf-worker/create-pdf-app';
import { createPDFWorkerClient } from '@/pdf-worker/pdf-worker-contract';
import { openSnapshot, seedBaseline } from '@/test-utils/test-database';
import { createVaultApp } from '@/vault/create-vault-app';
import { createVaultClient } from '@/vault/vault-contract';
import { importAESKey, type VaultKeys } from '@/vault/vault-crypto';
import { importReceiptSigningKey } from '@/vault/sign-receipt';
import { toReceiptPublicKey, type ReceiptKeySets } from '@/receipts/receipts-shared';
import type { DeadlinePassDeps } from '@/deadlines/deadline-pass-deps';
import { runDeadlinePass } from '@/deadlines/run-deadline-pass';
import { createMemoryMarkerStore } from '@/events/events-contract';
import { createStripePaymentProvider, type PaymentsConfig } from '@/payments/payments-contract';
import { createFakeMailProvider, createLobAddressVerifier, createLobMailProvider, routeMailByMode, type PostalAddress } from '@/mail/mail-contract';
import { consumeTask, TASK_MAX_RETRIES, readTaskRetryDelaySeconds, type TaskDeps } from '@/api/consume-task';
import type { TaskMessage } from '@/tasks/tasks-contract';
import { createQRDecoder } from '@/intake/intake-contract';
import { createStaffApp } from '@/staff/create-staff-app';
import { readReaderWasm } from '@/test-utils/read-stamped-pdf';
import { createTimedQueue, type TimedMessage } from '@/test-utils/timed-queue';
import { handleDeadLetter } from '@/webhooks/handle-dead-letter';
import { handleWebhookMessage } from '@/webhooks/handle-webhook-message';
import { sweepOutbox } from '@/webhooks/sweep-outbox';
import type { WebhookDeps } from '@/webhooks/webhook-deps';
import { WEBHOOK_MAX_CRASH_RETRIES, type WebhookMessage } from '@/webhooks/webhooks-contract';

const TEST_START = new Date('2026-01-05T15:00:00Z');

// Fake, low-entropy test secrets built at load time: nothing here looks
// like a real key to a secrets scanner.
function testKey(fill: number): string {
  return encodeBase64URL(new Uint8Array(32).fill(fill));
}

export const TEST_SECRETS = {
  apiKeyPepper: `test-api-key-pepper-${'0'.repeat(16)}`,
  signerLinkPepper: `test-signer-link-pepper-${'0'.repeat(16)}`,
  documentKEK: testKey(1),
  accountKeyKEK: testKey(2),
  webhookSecretKEK: testKey(3),
  signerSessionKey: `test-signer-session-key-${'0'.repeat(16)}`,
  filesLinkSigningKey: `test-files-link-signing-key-${'0'.repeat(16)}`,
  pageCodePepper: `test-page-code-pepper-${'0'.repeat(16)}`,
  staffFilesLinkKey: `test-staff-files-link-key-${'0'.repeat(16)}`,
} as const;

// The secrets the auth Worker reads.
const TEST_AUTH_SECRETS = {
  passwordPepper: `test-password-pepper-${'0'.repeat(16)}`,
  sessionPepper: `test-session-pepper-${'0'.repeat(16)}`,
  emailTokenPepper: `test-email-token-pepper-${'0'.repeat(16)}`,
  signUpLinkKey: testKey(5),
  apiKeyPepper: TEST_SECRETS.apiKeyPepper,
} as const;

// The secrets the API Worker reads.
export const TEST_API_SECRETS = {
  apiKeyPepper: TEST_SECRETS.apiKeyPepper,
  signerLinkPepper: TEST_SECRETS.signerLinkPepper,
  signerSessionKey: TEST_SECRETS.signerSessionKey,
  filesLinkSigningKey: TEST_SECRETS.filesLinkSigningKey,
  pageCodePepper: TEST_SECRETS.pageCodePepper,
  sessionPepper: TEST_AUTH_SECRETS.sessionPepper,
} as const;

// Each mode's Stripe webhook signing secret in tests.
export const TEST_STRIPE_WEBHOOK_SECRETS = { test: `whsec_test_${'0'.repeat(24)}`, live: `whsec_live_${'0'.repeat(24)}` } as const;

// Each mode's Lob webhook secret in tests.
export const TEST_LOB_WEBHOOK_SECRETS = { test: `lob_whsec_test_${'0'.repeat(24)}`, live: `lob_whsec_live_${'0'.repeat(24)}` } as const;

// Our PO box as the letters' sender in tests.
// Also the cover sheet's return address, as MAIL_FROM_ADDRESS.
export const TEST_MAIL_FROM = { name: 'Synthetic Returns', line1: 'PO Box 1', city: 'Testville', state: 'KY', postal_code: '40403' } as const;

// The provider deps of an API app that never takes a payment or sends a
// letter: the concurrency suite's apps.
export function createUnusedPaymentDeps(database: AppDatabase): Pick<APIDeps, 'providerDatabase' | 'payments' | 'deadlines' | 'alertOperator' | 'tasks' | 'lobWebhookSecrets' | 'receiptKeySets' | 'email' | 'imb' | 'returnAddress'> {
  return {
    email: createCapturingEmailProvider(),
    receiptKeySets: { live: [], test: [] },
    providerDatabase: database, deadlines: createMemoryMarkerStore(), alertOperator: async () => false,
    payments: { providers: { test: null, live: null }, webhookSecrets: { test: null, live: null } },
    tasks: { sendBatch: async () => undefined }, lobWebhookSecrets: { test: null, live: null }, imb: null, returnAddress: TEST_MAIL_FROM,
  };
}

// The signer page's built HTML stands in for Vite's output in tests; the
// routes serve it as they would the real one.
const TEST_SIGNER_HTML = '<!doctype html><title>signer page</title><div id="root"></div>';
const TEST_DASHBOARD_HTML = '<!doctype html><title>dashboard page</title><div id="root"></div>';
const TEST_AUTH_HTML = '<!doctype html><title>auth page</title><div id="root"></div>';

// Stand-ins for the built docs site.
const TEST_DOCS_FILES = new Map([['/docs/index.html', 'docs home'], ['/docs/quickstart.html', 'docs quickstart'], ['/docs/404.html', 'docs not found'], ['/docs/llms.txt', 'docs index']]);

export async function fetchTestAssets(request: Request): Promise<Response> {
  const path = new URL(request.url).pathname;
  if (path === '/signer.html') return new Response(TEST_SIGNER_HTML, { headers: { 'content-type': 'text/html' } });
  if (path === '/auth.html') return new Response(TEST_AUTH_HTML, { headers: { 'content-type': 'text/html' } });
  if (path === '/dashboard.html') return new Response(TEST_DASHBOARD_HTML, { headers: { 'content-type': 'text/html' } });
  const doc = TEST_DOCS_FILES.get(path);
  if (doc !== undefined) return new Response(doc);
  return new Response('not found', { status: 404 });
}

// An Ed25519 key from a fixed low-entropy seed, as the JWK the receipt
// key secrets hold: the seed wrapped as PKCS#8 (RFC 8410), exported once.
const PKCS8_ED25519_PREFIX = [0x30, 0x2e, 0x02, 0x01, 0x00, 0x30, 0x05, 0x06, 0x03, 0x2b, 0x65, 0x70, 0x04, 0x22, 0x04, 0x20];

async function createTestReceiptJWK(fill: number): Promise<{ x: string; d: string }> {
  const pkcs8 = Uint8Array.from([...PKCS8_ED25519_PREFIX, ...new Uint8Array(32).fill(fill)]);
  const key = await crypto.subtle.importKey('pkcs8', pkcs8, { name: 'Ed25519' }, true, ['sign']);
  const jwk = await crypto.subtle.exportKey('jwk', key);
  if (jwk.x === undefined || jwk.d === undefined) throw new TypeError('Ed25519 JWK export without x or d');
  return { x: jwk.x, d: jwk.d };
}

const TEST_RECEIPT_KEY_FILLS = { live: 5, test: 6 } as const;

// The key sets the API publishes in tests: the public halves of the test
// vault's receipt keys.
async function readTestReceiptKeySets(): Promise<ReceiptKeySets> {
  return {
    live: [await toReceiptPublicKey('live', (await createTestReceiptJWK(TEST_RECEIPT_KEY_FILLS.live)).x)],
    test: [await toReceiptPublicKey('test', (await createTestReceiptJWK(TEST_RECEIPT_KEY_FILLS.test)).x)],
  };
}

export async function importTestVaultKeys(fills: { document: number; account: number; webhook: number }): Promise<VaultKeys> {
  return {
    documentKEK: await importAESKey(testKey(fills.document)),
    accountKeyKEK: await importAESKey(testKey(fills.account)),
    webhookSecretKEK: await importAESKey(testKey(fills.webhook)),
    accountSecretKEK: await importAESKey(testKey(4)),
    receiptKeys: {
      live: await importReceiptSigningKey('live', await createTestReceiptJWK(TEST_RECEIPT_KEY_FILLS.live)),
      test: await importReceiptSigningKey('test', await createTestReceiptJWK(TEST_RECEIPT_KEY_FILLS.test)),
    },
  };
}

// The API's own origins in tests. Caller file URLs and endpoints in tests
// use other hosts, answered by the fake fetcher below.
export const TEST_ORIGINS = { app: 'https://app.paperfulpost.test', files: 'https://files.paperfulpost.test' } as const;
// The staff host's origin in tests.
export const TEST_STAFF_ORIGIN = 'https://staff.paperfulpost.test';

// Outbound fetches for caller URLs: a handler per URL, set by each test.
// An unregistered URL fails as an unreachable host would.
function createFakeFetcher() {
  const handlers = new Map<string, (request: Request) => Response | Promise<Response>>();
  const requests: Request[] = [];
  return {
    handlers,
    requests,
    fetch: async (request: Request): Promise<Response> => {
      requests.push(request);
      const handler = handlers.get(request.url);
      if (handler === undefined) throw new TypeError(`fake fetcher: no handler for ${request.url}`);
      return handler(request);
    },
  };
}

// request is the call as sent, for a test that reads its body itself.
type PDFInterceptor = (pathname: string, forward: () => Promise<Response>, request: Request) => Promise<Response>;

type CallOutcome = { readonly code: string | null; readonly rows: Record<string, unknown>[] };

export type TestApp = Awaited<ReturnType<typeof setupApp>>;

async function setupApp() {
  const pg = await openSnapshot(inject('testDatabaseSnapshot'));
  const db: AppDatabase = drizzle({ client: pg });
  const clock = createTestClock(TEST_START);
  const vaultKeys = await importTestVaultKeys({ document: 1, account: 2, webhook: 3 });
  const vaultApp = createVaultApp({ resolveKeys: async () => vaultKeys });
  // Runs before each vault call, so a test can fail or hold one (by path).
  let interceptVault: ((pathname: string) => Promise<void>) | null = null;
  const vault = createVaultClient(async (request) => {
    if (interceptVault !== null) await interceptVault(new URL(request.url).pathname);
    return vaultApp.fetch(request);
  });
  // The pdf app, called in process as the vault is. A test can replace a
  // call's answer (by path): throw, as a dead isolate makes the binding's
  // fetch throw, or answer with a body that fails partway.
  const pdfApp = createPDFApp();
  let interceptPDF: PDFInterceptor | null = null;
  const forwardToPDF = async (request: Request): Promise<Response> => pdfApp.fetch(request);
  const pdf = createPDFWorkerClient(async (request) => {
    if (interceptPDF !== null) return interceptPDF(new URL(request.url).pathname, async () => forwardToPDF(request), request);
    return forwardToPDF(request);
  });
  const tables = await listTables(pg);
  const blobs = createMemoryBlobStore();
  const rateLimiter = createMemoryRateLimiter(() => clock.now());
  const fetcher = createFakeFetcher();
  const queue = createTimedQueue<WebhookMessage>(clock);
  const tasks = createTimedQueue<TaskMessage>(clock);
  // Stripe is the real client over the fake fetcher: a test answers
  // api.stripe.com itself.
  const payments: PaymentsConfig = {
    providers: { test: createStripePaymentProvider('sk_test_fake', fetcher.fetch), live: createStripePaymentProvider('sk_live_fake', fetcher.fetch) },
    webhookSecrets: TEST_STRIPE_WEBHOOK_SECRETS,
  };
  // Test mode mails through the fake, live mode through Lob over the fake
  // fetcher: a test answers api.lob.com itself.
  const mail = routeMailByMode({
    test: createFakeMailProvider({ vault, blobs }),
    live: createLobMailProvider({ apiKeys: { test: null, live: 'live_fake' }, from: TEST_MAIL_FROM, fetcher: fetcher.fetch }),
  });
  const outboxMarker = createMemoryMarkerStore();
  const deadlines = createMemoryMarkerStore();
  // The auth Worker, which the API app reaches for /auth/*, as the AUTH
  // binding does. Its email and operator alerts are kept in memory.
  const authEmail = createCapturingEmailProvider();
  // Work the auth app starts after its response; settled before a call
  // through the AUTH binding returns, so a test reads what it sent.
  const authLater: Promise<void>[] = [];
  const fetchAuth = async (request: Request): Promise<Response> => {
    const response = await auth.fetch(request);
    await Promise.all(authLater.splice(0));
    return response;
  };
  const operatorAlerts: AlertCode[] = [];
  // The API Worker's email: signer email only.
  const apiEmail = createCapturingEmailProvider();
  const auth = createAuthApp({
    resolveDeps: () => ({
      appEnv: 'test', appOrigin: TEST_ORIGINS.app, database: db, clock, vault, email: authEmail, botCheck: fakeBotCheck, turnstileSiteKey: null,
      rateLimiter, alertOperator: async (code) => operatorAlerts.push(code), assets: fetchTestAssets, secrets: TEST_AUTH_SECRETS, deadlines,
      runAfterResponse: (work) => { authLater.push(work()); },
    }),
  });
  const receiptKeySets = await readTestReceiptKeySets();
  // Null, as before USPS gives us a Mailer ID, unless a test sets it.
  const imb: { settings: ImbSettings | null } = { settings: null };
  // MAIL_FROM_ADDRESS; a test sets it to null to see a live create refuse.
  const returnAddress: { address: PostalAddress | null } = { address: TEST_MAIL_FROM };
  const api = createAPIApp({
    resolveDeps: () => ({
      receiptKeySets,
      auth: fetchAuth, appEnv: 'test',
      database: db, publicDatabase: db, assets: fetchTestAssets, vault, pdf, blobs, clock, rateLimiter, fetcher: fetcher.fetch, origins: TEST_ORIGINS,
      queue, outboxMarker, secrets: TEST_API_SECRETS, mail, tasks, lobWebhookSecrets: TEST_LOB_WEBHOOK_SECRETS,
      verifyAddress: createLobAddressVerifier('live_fake', fetcher.fetch), email: apiEmail,
      providerDatabase: db, deadlines, alertOperator: async (code) => operatorAlerts.push(code),
      payments, imb: imb.settings, returnAddress: returnAddress.address,
    }),
  });
  // The webhooks Worker's database, counting every query it sends, so a
  // test can show an idle sweep sends none.
  const webhookQueries = { count: 0 };
  const webhookDatabase: AppDatabase = drizzle({ client: pg, logger: { logQuery: () => { webhookQueries.count += 1; } } });
  const webhookDeps: WebhookDeps = {
    alertOperator: async (code) => operatorAlerts.push(code),
    openDatabase: () => webhookDatabase, vault, queue, outboxMarker, clock, fetcher: fetcher.fetch,
    ownHosts: [new URL(TEST_ORIGINS.app).hostname, new URL(TEST_ORIGINS.files).hostname], relay: null,
  };
  // The deadlines Worker's pass over the same DEADLINES store, counting
  // each time it opens its database, so a test can show an idle pass opens
  // none.
  const deadlineOpens = { count: 0 };
  const deadlineStore = {
    get: deadlines.get,
    put: deadlines.put,
    listKeys: async (prefix: string) => [...deadlines.values.keys()].filter((key) => key.startsWith(prefix)).sort(),
    delete: async (key: string) => {
      deadlines.values.delete(key);
    },
  };
  const deadlinePassDeps: DeadlinePassDeps = {
    alertOperator: async (code) => operatorAlerts.push(code),
    openDatabase: () => {
      deadlineOpens.count += 1;
      return db;
    },
    // The purge login's connection, here the same database.
    openPurgeDatabase: () => db,
    markers: deadlineStore, deadlines: deadlineStore, vault, queue, outboxMarker, clock, blobs,
  };
  // Runs every queue message that is due by the test clock, as the
  // Worker's queue handler would, until none is left; a message whose
  // handling throws goes back with the Worker's 150-second retry delay,
  // and after WEBHOOK_MAX_CRASH_RETRIES retries goes to the dead-letter
  // consumer, as Queues moves it (wrangler.jsonc).
  const deadLetters: WebhookMessage[] = [];
  const consume = async (message: TimedMessage<WebhookMessage>): Promise<void> => {
    try {
      await handleWebhookMessage(webhookDeps, message.body);
    } catch {
      if (message.retries < WEBHOOK_MAX_CRASH_RETRIES) {
        queue.retry(message, 150);
        return;
      }
      deadLetters.push(message.body);
      await handleDeadLetter(webhookDeps, message.body);
    }
  };
  const drainWebhooks = async (): Promise<void> => {
    for (let round = 0; round < 200; round += 1) {
      const due = queue.takeDue();
      if (due.length === 0) return;
      for (const message of due) await consume(message);
    }
    throw new TypeError('drainWebhooks: the queue never emptied');
  };
  // The API Worker's pfp-tasks consumer, run as its queue handler would
  // over every due task, until none is left; a task that throws goes back
  // with the Worker's retry delay, and past its last retry to the dead
  // letter queue, which nothing consumes.
  // Its database counts every query, so a test can show an idle sweep
  // sends none.
  const taskQueries = { count: 0 };
  const taskDatabase: AppDatabase = drizzle({ client: pg, logger: { logQuery: () => { taskQueries.count += 1; } } });
  const taskDeps: TaskDeps = {
    providerDatabase: taskDatabase, vault, blobs, clock, outboxMarker, deadlines, queue, mail, tasks, alertOperator: async (code) => operatorAlerts.push(code), payments,
  };
  const deadTasks: TaskMessage[] = [];
  const consumeTimedTask = async (message: TimedMessage<TaskMessage>): Promise<void> => {
    const attempts = message.retries + 1;
    try {
      await consumeTask(taskDeps, message.body, attempts);
    } catch {
      if (attempts > TASK_MAX_RETRIES) deadTasks.push(message.body);
      else tasks.retry(message, readTaskRetryDelaySeconds(attempts));
    }
  };
  const drainTasks = async (): Promise<void> => {
    for (let round = 0; round < 200; round += 1) {
      const due = tasks.takeDue();
      if (due.length === 0) return;
      for (const message of due) await consumeTimedTask(message);
    }
    throw new TypeError('drainTasks: the queue never emptied');
  };
  const files = createFilesApp({
    resolveDeps: () => ({
      database: db, vault, blobs, clock, rateLimiter, appOrigin: TEST_ORIGINS.app, staffOrigin: TEST_STAFF_ORIGIN,
      secrets: { signerLinkPepper: TEST_SECRETS.signerLinkPepper, filesLinkSigningKey: TEST_SECRETS.filesLinkSigningKey, staffFilesLinkKey: TEST_SECRETS.staffFilesLinkKey },
    }),
  });
  // The staff app with the intake, signed in locally as the staff member
  // with the given email (the local dev identity), with the real decoder.
  const decodeQR = createQRDecoder({ wasmBinary: readReaderWasm() });
  // What the staff Worker reaches for the intake beyond its database.
  const staffIntakeDeps = {
    vault, pdf, blobs, queue, outboxMarker, deadlines, decodeQR, filesOrigin: TEST_ORIGINS.files,
    secrets: { pageCodePepper: TEST_SECRETS.pageCodePepper, staffFilesLinkKey: TEST_SECRETS.staffFilesLinkKey, apiKeyPepper: TEST_SECRETS.apiKeyPepper },
  };
  const staffApps = new Map<string, ReturnType<typeof createStaffApp>>();
  const staffAs = (email: string): ReturnType<typeof createStaffApp> => {
    const known = staffApps.get(email);
    if (known !== undefined) return known;
    const created = createStaffApp({
      resolveDeps: () => ({
        origin: TEST_STAFF_ORIGIN, database: db, clock, rateLimiter, identity: { kind: 'local_dev', email }, alertOperator: async (code) => operatorAlerts.push(code),
        assets: fetchTestAssets, ...staffIntakeDeps,
      }),
    });
    staffApps.set(email, created);
    return created;
  };
  const sql = async <Row,>(text: string, params: unknown[] = []): Promise<Row[]> => (await pg.query<Row>(text, params)).rows;
  const hashAPIKey = async (rawKey: string): Promise<string> => computeHMAC(TEST_SECRETS.apiKeyPepper, rawKey);
  const hashLinkToken = async (token: string): Promise<string> => computeHMAC(TEST_SECRETS.signerLinkPepper, token);
  const hashPageCode = async (code: string): Promise<string> => computeHMAC(TEST_SECRETS.pageCodePepper, code);

  return {
    pg,
    db,
    clock,
    vault,
    // Sets or clears the hook run before every vault call; reset clears it.
    setVaultInterceptor: (intercept: ((pathname: string) => Promise<void>) | null): void => {
      interceptVault = intercept;
    },
    // Sets or clears the hook that answers pdf Worker calls; reset clears it.
    setPDFInterceptor: (intercept: PDFInterceptor | null): void => {
      interceptPDF = intercept;
    },
    // The public API app (with the signer page) and what it reaches
    // beyond the database; the files app serves pdf_url and download links.
    api,
    // The auth Worker's app, its sent email and the operator alerts of it
    // and of the API.
    auth,
    // Settles what the auth app started after a response it gave directly.
    settleAuthLater: async () => { await Promise.all(authLater.splice(0)); },
    authEmail,
    apiEmail,
    operatorAlerts,
    files,
    staffAs,
    staffIntakeDeps,
    blobs,
    // The DEADLINES KV namespace the API and auth Workers write deadline
    // markers to, and the deadlines Worker's hourly pass over it.
    deadlines,
    imb,
    returnAddress,
    deadlinePass: { deps: deadlinePassDeps, opens: deadlineOpens, run: async () => runDeadlinePass(deadlinePassDeps) },
    rateLimiter,
    fetcher,
    // The pfp-tasks queue, its consumer run over every due task, and the
    // tasks that used their last retry.
    tasks: { queue: tasks, deps: taskDeps, drain: drainTasks, dead: deadTasks, queries: taskQueries },
    // Superuser access for arranging state and asserting on it. Never used
    // to exercise behavior under test.
    sql,
    hashAPIKey,
    hashLinkToken,
    hashPageCode,
    // What seed scenarios need: the test vault and the test peppers.
    scenarioDeps: { vault, hashAPIKey, hashLinkToken } satisfies ScenarioDeps,
    // The webhooks Worker: its deps, the queue and KV it shares
    // with the API, a query count of its own database, and its two
    // handlers driven by the test.
    webhooks: {
      deps: webhookDeps,
      queue,
      outboxMarker,
      queries: webhookQueries,
      deadLetters,
      drain: drainWebhooks,
      sweep: async (): Promise<number | null> => sweepOutbox(webhookDeps),
    },
    // The Workers' own path: runInTransaction as a role, with the key HMAC
    // and the test clock set the way every Worker sets them.
    transact: async <T,>(options: { role: DBRole; apiKeyHMAC: string | null }, work: (tx: AppTransaction) => Promise<T>): Promise<T> =>
      runInTransaction(db, { ...options, clockOverride: clock.now() }, work),
    // Raw SQL as a role with pfp.api_key set to any value (a real HMAC, a
    // forged one or a signer token's), pfp.session and pfp.session_mode to
    // any session token HMAC and mode, pfp.staff_request to any request ID
    // and pfp.staff_subject to any Access subject, rolled back unless told to
    // commit.
    // Returns the ERR code the database raised, or the rows. The admin
    // login role is accepted too, as the local admin command connects.
    callAs: async (call: {
      role: DBRole | 'pfp_admin_dev_login' | 'pfp_admin'; apiKeyHMAC?: string | null; session?: { tokenHMAC: string; mode: string }; staffRequest?: string; staffSubject?: string;
      commit?: boolean; text: string; params?: unknown[];
    }): Promise<CallOutcome> => {
      await pg.exec('begin');
      try {
        await pg.query(`select set_config('pfp.api_key', $1, true), set_config('pfp.now', $2, true), set_config('pfp.staff_request', $3, true),
          set_config('pfp.staff_subject', $4, true), set_config('pfp.session', $5, true), set_config('pfp.session_mode', $6, true)`, listCallSettings(call, clock.now()));
        await pg.exec(`set local role ${call.role}`);
        const rows = (await pg.query<Record<string, unknown>>(call.text, call.params ?? [])).rows;
        await pg.exec(call.commit === true ? 'commit' : 'rollback');
        return { code: null, rows };
      } catch (error) {
        await pg.exec('rollback');
        const message = error instanceof Error ? error.message : String(error);
        return { code: /^ERR_[A-Z_]+/u.exec(message)?.[0] ?? `UNEXPECTED ${message}`, rows: [] };
      }
    },
    reset: async (): Promise<void> => {
      await pg.exec(`truncate ${tables.join(', ')} restart identity cascade`);
      await seedBaseline(pg);
      clock.set(TEST_START);
      interceptVault = null;
      interceptPDF = null;
      blobs.objects.clear();
      rateLimiter.reset();
      fetcher.handlers.clear();
      fetcher.requests.length = 0;
      queue.reset();
      deadLetters.length = 0;
      tasks.reset();
      deadTasks.length = 0;
      taskQueries.count = 0;
      outboxMarker.values.clear();
      outboxMarker.counts.reads = 0;
      outboxMarker.counts.writes = 0;
      outboxMarker.refuseWrites = false;
      deadlines.values.clear();
      deadlines.counts.reads = 0;
      deadlines.counts.writes = 0;
      deadlines.refuseWrites = false;
      deadlines.failWrites = false;
      imb.settings = null;
      returnAddress.address = TEST_MAIL_FROM;
      authEmail.sent.length = 0;
      apiEmail.sent.length = 0;
      operatorAlerts.length = 0;
      webhookQueries.count = 0;
      deadlineOpens.count = 0;
    },
    close: async (): Promise<void> => {
      await pg.close();
    },
  };
}

type CallSettings = { apiKeyHMAC?: string | null; session?: { tokenHMAC: string; mode: string }; staffRequest?: string; staffSubject?: string };

function listCallSettings(call: CallSettings, now: Date): string[] {
  return [call.apiKeyHMAC ?? '', now.toISOString(), call.staffRequest ?? '', call.staffSubject ?? '', call.session?.tokenHMAC ?? '', call.session?.mode ?? ''];
}

async function listTables(pg: PGlite): Promise<string[]> {
  const result = await pg.query<{ name: string }>(
    `select format('%I.%I', schemaname, tablename) as name from pg_tables
     where schemaname = 'public' and tablename <> '__migrations' order by 1`,
  );
  return result.rows.map((row) => row.name);
}

// One app per test file, state reset before each test.
export function useTestApp(): TestApp {
  let app: TestApp | undefined;
  beforeAll(async () => {
    app = await setupApp();
  });
  beforeEach(async () => {
    await app?.reset();
  });
  afterAll(async () => {
    await app?.close();
  });
  // Waiver (rule 6): the app exists only once beforeAll has run, but tests
  // take it at collection time. A Proxy forwards to it; tests only.
  /* eslint-disable no-restricted-globals, @typescript-eslint/consistent-type-assertions, @typescript-eslint/no-unsafe-return -- forwarding proxy for the test app, see the comment above */
  return new Proxy({} as TestApp, {
    get: (_target, property) => {
      if (app === undefined) throw new TypeError('useTestApp: used outside a test');
      return Reflect.get(app, property);
    },
  });
  /* eslint-enable no-restricted-globals, @typescript-eslint/consistent-type-assertions, @typescript-eslint/no-unsafe-return -- end of the proxy waiver */
}
