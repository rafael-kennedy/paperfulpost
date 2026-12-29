// Account isolation and identity: identity
// comes only from the pfp.api_key HMAC or the dashboard's pfp.session HMAC
// (with the mode it asks for), and every row pfp_app can read or write is
// held to that identity's account and mode. Adapted from OnlyHuman's
// cross-account function tests.
import { sql } from 'drizzle-orm';
import { describe, expect, it } from 'vitest';
import { queryRows } from '@/database/database-contract';
import { useTestApp } from '@/test-utils/setup-app';
import { startScenario } from '@/test-utils/scenario';
import { insertGeneratedRow } from '@/seed/insert-generated-row';
import { seedAccount, seedAPIKey, seedRequest, seedWebhookEndpoint, type ScenarioContext, type SeededAccount } from '@/seed/scenarios/scenario-builders';
import type { Mode } from '@/accounts/accounts-shared';
import { embedOriginsTable } from '@/accounts/accounts-schema';
import { generateEmbedOrigin } from '@/accounts/generate-embed-origin';
import { eventOutboxTable, eventsTable } from '@/events/events-schema';
import { generateEvent, generateOutboxRow } from '@/events/generate-event';
import { filesTable } from '@/files/files-schema';
import { generateFile } from '@/files/generate-file';
import { idempotencyKeysTable } from '@/idempotency/idempotency-schema';
import { generateIdempotencyKey } from '@/idempotency/generate-idempotency-key';
import { requestLogsTable } from '@/request-logs/request-logs-schema';
import { generateRequestLog } from '@/request-logs/generate-request-log';
import { webhookDeliveriesTable } from '@/webhooks/webhooks-schema';
import { generateWebhookDelivery } from '@/webhooks/generate-webhook-delivery';
import { accountSessionsTable, accountUsersTable } from '@/auth/auth-schema';
import { generateAccountSession } from '@/auth/generate-account-session';
import { generateAccountUser, generateAccountUserWithMFA } from '@/auth/generate-account-user';
import { HOUR } from '@/clock/clock-contract';
import { accountBalancesTable, ledgerEntriesTable } from '@/billing/billing-schema';
import { generateAccountBalance } from '@/billing/generate-account-balance';
import { generateLedgerEntry } from '@/billing/generate-ledger-entry';
import { legalAcceptancesTable, legalDocumentsTable } from '@/legal/legal-schema';
import { generateLegalAcceptance } from '@/legal/generate-legal-acceptance';
import { generateLegalDocument } from '@/legal/generate-legal-document';
import { outboundEventsTable } from '@/mail/mail-schema';
import { generateOutboundEvent } from '@/mail/generate-outbound-event';
import { postalEventsTable } from '@/postal/postal-schema';
import { generatePostalEvent } from '@/postal/generate-postal-event';
import { topUpsTable } from '@/payments/payments-schema';
import { generateTopUp } from '@/payments/generate-top-up';
import { accountExportsTable } from '@/account-close/account-close-schema';
import { generateAccountExport } from '@/account-close/generate-account-export';
import { taskOutboxTable } from '@/tasks/tasks-schema';
import { generateTaskRow } from '@/tasks/generate-task-row';
import { attestationsTable, intakesTable } from '@/intake/intake-schema';
import { generateAttestation } from '@/intake/generate-attestation';
import { generateOriginal } from '@/originals/generate-original';
import { originalsTable } from '@/originals/originals-schema';
import { generateSplitIntake } from '@/intake/generate-intake';
import { staffTable } from '@/staff/staff-schema';
import { generateStaff } from '@/staff/generate-staff';
import { receiptAddendaTable, receiptsTable } from '@/receipts/receipts-schema';
import { generateReceipt, generateReceiptAddendum } from '@/receipts/generate-receipt';

const app = useTestApp();

// Every account-scoped table gets rows of this account in this mode.
async function fillMode(context: ScenarioContext, account: SeededAccount, mode: Mode): Promise<string> {
  const owner = { accountID: account.accountID, mode };
  const request = await seedRequest(context, account, { status: 'awaiting_signer', mode });
  const endpoint = await seedWebhookEndpoint(context, owner);
  const event = generateEvent({ ...owner, requestID: request.requestID }, context.rng);
  await insertGeneratedRow(context.sql, eventsTable, event);
  const outbox = generateOutboxRow({ ...owner, eventID: event.id }, context.rng);
  await insertGeneratedRow(context.sql, eventOutboxTable, outbox);
  await insertGeneratedRow(context.sql, webhookDeliveriesTable, generateWebhookDelivery({ ...owner, outboxID: outbox.id, endpointID: endpoint.endpointID, eventID: event.id }, context.rng));
  await insertGeneratedRow(context.sql, filesTable, generateFile(owner, context.rng));
  await insertGeneratedRow(context.sql, idempotencyKeysTable, generateIdempotencyKey(owner, context.rng));
  await insertGeneratedRow(context.sql, requestLogsTable, generateRequestLog({ ...owner, apiKeyID: account.testKey.id }, context.rng));
  await insertGeneratedRow(context.sql, embedOriginsTable, generateEmbedOrigin(owner, context.rng));
  const topUp = generateTopUp(owner, context.rng);
  await insertGeneratedRow(context.sql, topUpsTable, topUp);
  await insertGeneratedRow(context.sql, ledgerEntriesTable, generateLedgerEntry({ ...owner, kind: 'top_up', cents: topUp.amountCents, topUpID: topUp.id }, context.rng));
  await insertGeneratedRow(context.sql, accountBalancesTable, generateAccountBalance(owner, context.rng));
  await insertGeneratedRow(context.sql, outboundEventsTable, generateOutboundEvent({ ...owner, requestID: request.requestID }, context.rng));
  await insertGeneratedRow(context.sql, postalEventsTable, generatePostalEvent({ ...owner, requestID: request.requestID }, context.rng));
  await insertGeneratedRow(context.sql, taskOutboxTable, generateTaskRow({ ...owner, requestID: request.requestID }, context.rng));
  await insertGeneratedRow(context.sql, accountExportsTable, generateAccountExport(owner, context.rng));
  const inspector = generateStaff({}, context.rng);
  await insertGeneratedRow(context.sql, staffTable, inspector);
  const intake = generateSplitIntake({}, context.rng);
  await insertGeneratedRow(context.sql, intakesTable, intake);
  await insertGeneratedRow(context.sql, attestationsTable, generateAttestation({ ...owner, requestID: request.requestID, intakeID: intake.id, staffID: inspector.id }, context.rng));
  await insertGeneratedRow(context.sql, originalsTable, generateOriginal({ ...owner, requestID: request.requestID, filedBy: inspector.id }, context.rng));
  await insertGeneratedRow(context.sql, receiptsTable, generateReceipt({ ...owner, requestID: request.requestID }, context.rng));
  await insertGeneratedRow(context.sql, receiptAddendaTable, generateReceiptAddendum({ ...owner, requestID: request.requestID }, context.rng));
  return request.requestID;
}

// The account_id tables without a mode: the account's user and its legal
// acceptances.
async function fillAccount(context: ScenarioContext, account: SeededAccount): Promise<string> {
  const user = generateAccountUser({ accountID: account.accountID }, context.rng);
  await insertGeneratedRow(context.sql, accountUsersTable, user);
  const document = generateLegalDocument({}, context.rng);
  await insertGeneratedRow(context.sql, legalDocumentsTable, document);
  await insertGeneratedRow(context.sql, legalAcceptancesTable, generateLegalAcceptance({ accountID: account.accountID, userID: user.id, documentID: document.id }, context.rng));
  return user.id;
}

// A signed-in session of the user, fresh at the test clock; returns its
// token HMAC, which is what a dashboard transaction sets.
async function seedSession(context: ScenarioContext, owner: { readonly accountID: string; readonly userID: string }, overrides: Partial<typeof accountSessionsTable.$inferInsert> = {}): Promise<string> {
  const now = app.clock.now();
  const session = generateAccountSession({
    ...owner, createdAt: now, expiresAt: new Date(now.getTime() + 24 * 7 * HOUR), idleExpiresAt: new Date(now.getTime() + 12 * HOUR), ...overrides,
  }, context.rng);
  await insertGeneratedRow(context.sql, accountSessionsTable, session);
  return session.tokenHMAC;
}

async function arrangeTwoAccounts() {
  const context = startScenario(app, 4242);
  const a = await seedAccount(context);
  const b = await seedAccount(context);
  const liveKeyA = await seedAPIKey(context, a, 'live');
  const userA = await fillAccount(context, a);
  const userB = await fillAccount(context, b);
  const sessionA = await seedSession(context, { accountID: a.accountID, userID: userA });
  const sessionB = await seedSession(context, { accountID: b.accountID, userID: userB });
  const requestA = await fillMode(context, a, 'test');
  const liveRequestA = await fillMode(context, a, 'live');
  const requestB = await fillMode(context, b, 'test');
  // A custody chain for A's request, appended as A's own key.
  const appended = await app.callAs({ role: 'pfp_app', apiKeyHMAC: a.testKey.hmac, commit: true, text: `select custody_append($1, 'request.created', '{}'::jsonb)`, params: [requestA] });
  expect(appended.code).toBeNull();
  return { context, a, b, userA, sessionA, sessionB, liveKeyA, requestA, liveRequestA, requestB };
}

// Tables with an account_id that pfp_app can see no column of. Any other
// account_id table is checked below, so none is skipped silently.
const UNREADABLE_BY_APP = ['account_freezes', 'account_sessions', 'audit_events', 'spend_counters'];
// account_id tables without a mode, which either mode's key reads.
const MODELESS = ['account_users', 'accounts', 'legal_acceptances'];

// Every account_id table pfp_app can read at least one column of, column
// grants included (api_keys and webhook_endpoints have only those).
async function listScopedTables(): Promise<string[]> {
  const rows = await app.sql<{ name: string; readable: boolean }>(`
    select c.table_name as name, has_any_column_privilege('pfp_app', format('public.%I', c.table_name), 'select') as readable
    from information_schema.columns c
    where c.table_schema = 'public' and c.column_name = 'account_id' order by 1`);
  expect(rows.filter((row) => !row.readable).map((row) => row.name)).toEqual(UNREADABLE_BY_APP);
  return rows.filter((row) => row.readable).map((row) => row.name);
}

// A identity as the Workers set one: a key's HMAC, or a dashboard session's
// token HMAC with the mode it asks for.
type Identity = string | { readonly apiKeyHMAC?: string; readonly session?: { readonly tokenHMAC: string; readonly mode: string } };

function asSettings(identity: Identity) {
  return typeof identity === 'string' ? { apiKeyHMAC: identity } : identity;
}

// count(*) needs select on any one column, so column-granted tables count
// too. A permission error is -1, which every identity treats as a failure.
async function countVisible(identity: Identity, table: string, where = 'true'): Promise<number> {
  const outcome = await app.callAs({ role: 'pfp_app', ...asSettings(identity), text: `select count(*)::int as n from ${table} where ${where}` });
  if (outcome.code !== null) return -1;
  return Number(outcome.rows[0]?.['n']);
}

describe('identity and account isolation', () => {
  it('shows a test key or a test-mode session only its own account and test mode in every table pfp_app can read', async () => {
    const world = await arrangeTwoAccounts();
    const tables = await listScopedTables();
    expect(tables).toEqual(expect.arrayContaining(['api_keys', 'webhook_endpoints', 'requests']));
    const identities: Record<string, { readonly a: Identity; readonly b: Identity }> = {
      key: { a: world.a.testKey.hmac, b: world.b.testKey.hmac },
      session: { a: { session: { tokenHMAC: world.sessionA, mode: 'test' } }, b: { session: { tokenHMAC: world.sessionB, mode: 'test' } } },
    };
    const leaks: string[] = [];
    for (const [kind, identity] of Object.entries(identities)) {
      for (const table of tables) {
        const ownKey = table === 'accounts' ? 'id' : 'account_id';
        const own = await countVisible(identity.a, table);
        if (own <= 0) leaks.push(`${kind} ${table}: account A sees none of its own rows (${String(own)})`);
        const foreign = await countVisible(identity.a, table, `${ownKey} <> '${world.a.accountID}'`);
        if (foreign !== 0) leaks.push(`${kind} ${table}: account A sees ${String(foreign)} rows of another account`);
        const otherMode = MODELESS.includes(table) ? 0 : await countVisible(identity.a, table, `mode <> 'test'`);
        if (otherMode !== 0) leaks.push(`${kind} ${table}: A's test identity sees ${String(otherMode)} live rows`);
        const fromB = await countVisible(identity.b, table, `${ownKey} = '${world.a.accountID}'`);
        if (fromB !== 0) leaks.push(`${kind} ${table}: account B sees ${String(fromB)} of A's rows`);
      }
    }
    expect(leaks).toEqual([]);
  });

  it('gives no identity to a session that is revoked, expired, idle, short of its second factor, closed, mixed with a key, or asking for live while live is off', async () => {
    const world = await arrangeTwoAccounts();
    const now = app.clock.now().getTime();
    const owner = { accountID: world.a.accountID, userID: world.userA };
    const mfaUser = generateAccountUserWithMFA({ accountID: world.b.accountID }, world.context.rng);
    await app.sql('delete from account_sessions where user_id in (select id from account_users where account_id = $1)', [world.b.accountID]);
    await app.sql('delete from legal_acceptances where account_id = $1', [world.b.accountID]);
    await app.sql('delete from account_users where account_id = $1', [world.b.accountID]);
    await insertGeneratedRow(app.sql, accountUsersTable, mfaUser);
    const closed = await seedAccount(world.context);
    const closedUser = await fillAccount(world.context, closed);
    await app.sql(`update accounts set close_state = 'closed', closing_at = now(), closed_at = now() where id = $1`, [closed.accountID]);
    const test = (tokenHMAC: string): Identity => ({ session: { tokenHMAC, mode: 'test' } });
    const identities: Record<string, Identity> = {
      revoked: test(await seedSession(world.context, owner, { revokedAt: new Date(now - HOUR) })),
      expired: test(await seedSession(world.context, owner, { createdAt: new Date(now - 200 * HOUR), expiresAt: new Date(now - 1000), idleExpiresAt: new Date(now - 2000) })),
      idle: test(await seedSession(world.context, owner, { idleExpiresAt: new Date(now - 1000) })),
      passwordOnlyWithMFA: test(await seedSession(world.context, { accountID: world.b.accountID, userID: mfaUser.id })),
      closedAccount: test(await seedSession(world.context, { accountID: closed.accountID, userID: closedUser })),
      withKey: { apiKeyHMAC: world.a.testKey.hmac, session: { tokenHMAC: world.sessionA, mode: 'test' } },
      liveWhileOff: { session: { tokenHMAC: world.sessionA, mode: 'live' } },
      noMode: { session: { tokenHMAC: world.sessionA, mode: '' } },
      unknownMode: { session: { tokenHMAC: world.sessionA, mode: 'prod' } },
      // The raw HMAC of a key set as a session, and a session's as a key.
      keyAsSession: test(world.a.testKey.hmac),
      sessionAsKey: world.sessionA,
    };
    const tables = await listScopedTables();
    const visible: string[] = [];
    for (const [name, identity] of Object.entries(identities)) {
      for (const table of tables) {
        const rows = await countVisible(identity, table);
        if (rows !== 0) visible.push(`${name} ${table}: ${String(rows)}`);
      }
    }
    expect(visible).toEqual([]);
    // The same user's session past its second factor does resolve.
    const verified = test(await seedSession(world.context, { accountID: world.b.accountID, userID: mfaUser.id }, { mfaVerifiedAt: new Date(now - HOUR) }));
    expect(await countVisible(verified, 'requests')).toBeGreaterThan(0);
    // Live through a session resolves once live mode is on.
    await app.sql('update platform_settings set live_mode_enabled = true where id = 1');
    expect(await countVisible({ session: { tokenHMAC: world.sessionA, mode: 'live' } }, 'requests', `mode = 'live'`)).toBeGreaterThan(0);
  });

  it('derives identity through runInTransaction exactly as the Workers set it', async () => {
    const world = await arrangeTwoAccounts();
    const rows = await app.transact({ role: 'pfp_app', apiKeyHMAC: world.a.testKey.hmac }, async (tx) =>
      queryRows(tx, sql`select id, mode, app_current_account_id() as account_id from requests order by id`));
    expect(rows).toEqual([{ id: world.requestA, mode: 'test', account_id: world.a.accountID }]);
  });

  it('gives no identity to a garbage, revoked, live, closed-account, signer-token or PDF-token HMAC', async () => {
    const world = await arrangeTwoAccounts();
    const revoked = await seedAPIKey(world.context, world.b, 'test');
    await app.sql('update api_keys set revoked_at = now() where id = $1', [revoked.id]);
    const closed = await seedAccount(world.context);
    await app.sql(`update accounts set close_state = 'closed', closing_at = now(), closed_at = now() where id = $1`, [closed.accountID]);
    const [link] = await app.sql<{ signer: string; pdf: string }>(
      'select signer_token_hmac as signer, pdf_token_hmac as pdf from requests where id = $1', [world.requestA]);
    const settings: Record<string, string> = {
      garbage: 'forged-value', empty: '', revoked: revoked.hmac, live: world.liveKeyA.hmac, closed: closed.testKey.hmac,
      signerToken: link?.signer ?? 'missing', pdfToken: link?.pdf ?? 'missing',
      // The raw key instead of its HMAC: a Worker that forgot to hash.
      rawKey: world.a.testKey.raw,
    };
    const tables = (await listScopedTables()).concat(['price_list']);
    const visible: string[] = [];
    for (const [name, hmac] of Object.entries(settings)) {
      for (const table of tables) {
        const rows = await countVisible(hmac, table);
        if (table === 'price_list' ? rows < 0 : rows !== 0) visible.push(`${name} ${table}: ${String(rows)}`);
      }
    }
    expect(visible).toEqual([]);
  });

  it('refuses writes into another account or mode, and updates nothing of another account', async () => {
    const world = await arrangeTwoAccounts();
    const insert = async (account: string, mode: string) => app.callAs({
      role: 'pfp_app', apiKeyHMAC: world.a.testKey.hmac,
      text: `insert into request_logs (account_id, mode, api_key_id, method, path, status, request_ref) values ($1, $2, 'key_x', 'GET', '/v1/events', 200, 'req_x')`,
      params: [account, mode],
    });
    expect((await insert(world.a.accountID, 'test')).code).toBeNull();
    expect((await insert(world.b.accountID, 'test')).code).toMatch(/row-level security/u);
    expect((await insert(world.a.accountID, 'live')).code).toMatch(/row-level security/u);
    const update = await app.callAs({
      role: 'pfp_app', apiKeyHMAC: world.a.testKey.hmac, text: `update requests set status_detail = 'in_mail' where id = $1 returning id`, params: [world.requestB],
    });
    expect(update).toEqual({ code: null, rows: [] });
    const move = await app.callAs({
      role: 'pfp_app', apiKeyHMAC: world.a.testKey.hmac, text: `update requests set mode = 'live' where id = $1`, params: [world.requestA],
    });
    expect(move.code).toMatch(/row-level security/u);
  });

  it('refuses every pfp_app function that takes a request from another account', async () => {
    const world = await arrangeTwoAccounts();
    // A new function taking an object ID fails here until it is listed and
    // shown to refuse another account.
    const functions = await app.sql<{ name: string }>(`
      select p.proname as name from pg_proc p join pg_namespace n on n.oid = p.pronamespace
      where n.nspname = 'public' and p.proname not like 'app\\_%' and has_function_privilege('pfp_app', p.oid, 'execute')
        and pg_get_function_identity_arguments(p.oid) ~ 'p_[a-z_]*id ' order by 1`);
    expect(functions.map((row) => row.name)).toEqual([
      'account_export_end', 'api_key_revoke', 'custody_append', 'event_resend', 'ledger_append', 'original_extend', 'original_release_address', 'original_release_confirm', 'original_release_create',
      'receipt_addendum_payload', 'receipt_addendum_record', 'receipt_payload', 'receipt_record', 'request_close_without_paper', 'request_delete_data',
      'request_object_removed', 'retention_request_next_due', 'spend_counter_take', 'top_up_attach_session', 'webhook_endpoint_rotate_secret',
    ]);
    // Originals: another account's request or release is never found, and
    // nothing of it changes.
    await app.sql(`update originals set hold_until = $2, release_id = 'rel_crossaccount0000', release_status = 'pending',
      release_address_sealed = 'v1.sealed', release_requested_at = $2 where request_id = $1`, [world.requestB, new Date(app.clock.now().getTime() + 86_400_000)]);
    await app.sql(`update requests set status = 'completed', status_detail = null, outcome = 'signed', closed_at = $2,
      signer_token_hmac = null, signer_link_hmac = null, pdf_token_hmac = null where id = $1`, [world.requestB, app.clock.now()]);
    const beforeB = await app.sql('select * from originals where request_id = $1', [world.requestB]);
    const extend = await app.callAs({ role: 'pfp_app', apiKeyHMAC: world.a.testKey.hmac, text: 'select * from original_extend($1, 30)', params: [world.requestB] });
    expect(extend.code).toBe('ERR_NOT_FOUND');
    const release = await app.callAs({
      role: 'pfp_app', apiKeyHMAC: world.a.testKey.hmac, text: `select original_release_create($1, 'rel_crossaccount0001', 'v1.sealed')`, params: [world.requestB],
    });
    expect(release.code).toBe('ERR_NOT_FOUND');
    const confirm = await app.callAs({ role: 'pfp_app', ...asSettings({ session: { tokenHMAC: world.sessionA, mode: 'test' } }), text: `select original_release_confirm('rel_crossaccount0000')` });
    expect(confirm.code).toBe('ERR_NOT_FOUND');
    const address = await app.callAs({ role: 'pfp_app', ...asSettings({ session: { tokenHMAC: world.sessionA, mode: 'test' } }), text: `select * from original_release_address('rel_crossaccount0000')` });
    expect(address.code).toBe('ERR_NOT_FOUND');
    const close = await app.callAs({ role: 'pfp_app', apiKeyHMAC: world.a.testKey.hmac, text: 'select request_close_without_paper($1)', params: [world.requestB] });
    expect(close.code).toBeNull();
    const due = await app.callAs({ role: 'pfp_app', apiKeyHMAC: world.a.testKey.hmac, text: 'select retention_request_next_due($1) as due', params: [world.requestB] });
    expect(due.rows).toEqual([{ due: null }]);
    expect(await app.sql('select * from originals where request_id = $1', [world.requestB])).toEqual(beforeB);
    // Nor is the same account's request of the other mode: A's test key
    // against A's live request.
    await app.sql(`update originals set hold_until = $2 where request_id = $1`, [world.liveRequestA, new Date(app.clock.now().getTime() + 86_400_000)]);
    await app.sql(`update requests set status = 'completed', status_detail = null, outcome = 'signed', closed_at = $2,
      signer_token_hmac = null, signer_link_hmac = null, pdf_token_hmac = null where id = $1`, [world.liveRequestA, app.clock.now()]);
    const beforeLive = await app.sql('select * from originals where request_id = $1', [world.liveRequestA]);
    expect((await app.callAs({ role: 'pfp_app', apiKeyHMAC: world.a.testKey.hmac, text: 'select * from original_extend($1, 30)', params: [world.liveRequestA] })).code)
      .toBe('ERR_NOT_FOUND');
    expect((await app.callAs({
      role: 'pfp_app', apiKeyHMAC: world.a.testKey.hmac, text: `select original_release_create($1, 'rel_crossmode00000001', 'v1.sealed')`, params: [world.liveRequestA],
    })).code).toBe('ERR_NOT_FOUND');
    expect(await app.sql('select * from originals where request_id = $1', [world.liveRequestA])).toEqual(beforeLive);
    // Keys and endpoint secrets: only the identity's own account and mode.
    const sessionA = { session: { tokenHMAC: world.sessionA, mode: 'test' } };
    const sessionB = { session: { tokenHMAC: world.sessionB, mode: 'test' } };
    // Exports: only the session's own building export changes.
    const [exportA] = await app.sql<{ id: string }>(`insert into account_exports (id, account_id, mode, status, object_key, delete_due)
      values ('exp_crossaccount', $1, 'test', 'building', 'exports/crossaccount', $2) returning id`, [world.a.accountID, app.clock.now()]);
    const endExport = async (identity: Identity) => app.callAs({ role: 'pfp_app', ...asSettings(identity), text: `select account_export_end($1, 'failed', null)`, params: [exportA?.id] });
    expect((await endExport(sessionB)).code).toBe('ERR_NOT_FOUND');
    expect((await endExport(world.a.testKey.hmac)).code).toBe('ERR_NOT_FOUND');
    expect((await endExport(sessionA)).code).toBeNull();
    const revoke = async (identity: Identity, keyID: string) => app.callAs({ role: 'pfp_app', ...asSettings(identity), text: 'select api_key_revoke($1)', params: [keyID] });
    expect((await revoke(sessionB, world.a.testKey.id)).code).toBe('ERR_NOT_FOUND');
    expect((await revoke(sessionA, world.liveKeyA.id)).code).toBe('ERR_NOT_FOUND');
    expect((await revoke(sessionA, world.a.testKey.id)).code).toBeNull();
    const endpointOf = async (accountID: string) => String((await app.sql<{ id: string }>(`select id from webhook_endpoints where account_id = $1 and mode = 'test'`, [accountID]))[0]?.id);
    const rotate = async (identity: Identity, endpointID: string) => app.callAs({
      role: 'pfp_app', ...asSettings(identity), text: `select webhook_endpoint_rotate_secret($1, 'wrapped', 1)`, params: [endpointID],
    });
    expect((await rotate(sessionB, await endpointOf(world.a.accountID))).code).toBe('ERR_NOT_FOUND');
    expect((await rotate(world.b.testKey.hmac, await endpointOf(world.a.accountID))).code).toBe('ERR_NOT_FOUND');
    expect((await rotate(sessionA, await endpointOf(world.a.accountID))).code).toBeNull();
    // A pending top-up's Checkout Session: only the session's own account.
    await app.sql(`insert into top_ups (id, account_id, mode, amount_cents) values ('tu_crossaccount', $1, 'test', 2500)`, [world.a.accountID]);
    const attach = async (identity: Identity) => app.callAs({
      role: 'pfp_app', ...asSettings(identity), text: `select top_up_attach_session('tu_crossaccount', 'cs_test_crossaccount')`,
    });
    expect((await attach(sessionB)).code).toBe('ERR_NOT_FOUND');
    expect((await attach(world.a.testKey.hmac)).code).toBe('ERR_NOT_FOUND');
    expect((await attach(sessionA)).code).toBeNull();
    // Ledger and spend counters: only the key's own account and mode.
    const charge = async (hmac: string, accountID: string, mode: string, requestID: string) => app.callAs({
      role: 'pfp_app', apiKeyHMAC: hmac, text: `select * from ledger_append($1, $2, 'charge', -200, $3, null, null, null)`, params: [accountID, mode, requestID],
    });
    expect((await charge(world.b.testKey.hmac, world.a.accountID, 'test', world.requestA)).code).toBe('ERR_NOT_FOUND');
    expect((await charge(world.a.testKey.hmac, world.a.accountID, 'test', world.requestB)).code).toBe('ERR_NOT_FOUND');
    expect((await charge(world.a.testKey.hmac, world.a.accountID, 'live', world.requestA)).code).toBe('ERR_NOT_FOUND');
    expect((await charge(world.a.testKey.hmac, world.a.accountID, 'test', world.requestA)).code).toBeNull();
    // A refund or settle comes only from a charge line moving (the
    // request_charges trigger), never from a direct call.
    for (const kind of ['refund', 'settle']) {
      expect((await app.callAs({
        role: 'pfp_app', apiKeyHMAC: world.a.testKey.hmac, text: `select * from ledger_append($1, 'test', $2, 200, $3, null, null, null)`, params: [world.a.accountID, kind, world.requestA],
      })).code).toBe('ERR_INTERNAL');
    }
    const take = async (hmac: string, accountID: string) => app.callAs({
      role: 'pfp_app', apiKeyHMAC: hmac, text: `select * from spend_counter_take('signer_email', $1, 'test')`, params: [accountID],
    });
    expect((await take(world.b.testKey.hmac, world.a.accountID)).code).toBe('ERR_NOT_FOUND');
    expect((await take(world.a.testKey.hmac, world.a.accountID)).code).toBeNull();
    // Resending an event: only the key's own account and mode, never B's.
    const eventOf = async (requestID: string) => String((await app.sql<{ id: string }>('select id from events where request_id = $1', [requestID]))[0]?.id);
    const resend = async (hmac: string, eventID: string) => app.callAs({ role: 'pfp_app', apiKeyHMAC: hmac, text: 'select * from event_resend($1)', params: [eventID] });
    expect((await resend(world.b.testKey.hmac, await eventOf(world.requestA))).code).toBe('ERR_NOT_FOUND');
    expect((await resend(world.a.testKey.hmac, await eventOf(world.requestB))).code).toBe('ERR_NOT_FOUND');
    expect((await resend(world.a.testKey.hmac, await eventOf(world.requestA))).code).toBeNull();
    const append = async (hmac: string, requestID: string) => app.callAs({
      role: 'pfp_app', apiKeyHMAC: hmac, text: `select custody_append($1, 'status.advanced', '{}'::jsonb)`, params: [requestID],
    });
    expect((await append(world.b.testKey.hmac, world.requestA)).code).toBe('ERR_NOT_FOUND');
    expect((await append(world.a.testKey.hmac, world.requestB)).code).toBe('ERR_NOT_FOUND');
    expect((await append(world.a.testKey.hmac, world.requestA)).code).toBeNull();
    // Receipts: built and recorded only for the key's own account and mode.
    const head = 'a'.repeat(64);
    const receiptCalls = [
      'select * from receipt_payload($1)', 'select * from receipt_addendum_payload($1)',
      `select receipt_record($1, 'a.b.c', '${head}')`, `select receipt_addendum_record($1, 1, 'a.b.c', '${head}')`,
    ];
    for (const text of receiptCalls) {
      const call = async (hmac: string, requestID: string) => app.callAs({ role: 'pfp_app', apiKeyHMAC: hmac, text, params: [requestID] });
      expect((await call(world.b.testKey.hmac, world.requestA)).code, text).toBe('ERR_NOT_FOUND');
      expect((await call(world.liveKeyA.hmac, world.requestA)).code, text).toBe('ERR_NOT_FOUND');
      expect((await call(world.a.testKey.hmac, world.requestB)).code, text).toBe('ERR_NOT_FOUND');
    }
    const deleteData = async (hmac: string, requestID: string) => app.callAs({
      role: 'pfp_app', apiKeyHMAC: hmac, text: 'select * from request_delete_data($1)', params: [requestID],
    });
    expect((await deleteData(world.b.testKey.hmac, world.requestA)).code).toBe('ERR_NOT_FOUND');
    expect((await deleteData(world.a.testKey.hmac, world.requestB)).code).toBe('ERR_NOT_FOUND');
    // A's own key reaches its request, which is still open.
    expect((await deleteData(world.a.testKey.hmac, world.requestA)).code).toBe('ERR_REQUEST_OPEN');
    // Forgetting a removed object: only for the identity's own request whose
    // data was deleted.
    const deleted = await seedRequest(world.context, world.a, { status: 'canceled', overrides: { stampedObjectKey: 'stamped/forget-me' } });
    expect((await app.callAs({ role: 'pfp_app', apiKeyHMAC: world.a.testKey.hmac, commit: true, text: 'select * from request_delete_data($1)', params: [deleted.requestID] })).code).toBeNull();
    const forget = async (hmac: string, requestID: string) => app.callAs({
      role: 'pfp_app', apiKeyHMAC: hmac, commit: true, text: `select request_object_removed($1, 'stamped/forget-me')`, params: [requestID],
    });
    expect((await forget(world.b.testKey.hmac, deleted.requestID)).code).toBe('ERR_NOT_FOUND');
    expect(await app.sql('select stamped_object_key from requests where id = $1', [deleted.requestID])).toEqual([{ stamped_object_key: 'stamped/forget-me' }]);
    expect((await forget(world.a.testKey.hmac, world.requestA)).code).toBe('ERR_NOT_FOUND');
    expect((await forget(world.a.testKey.hmac, deleted.requestID)).code).toBeNull();
    expect(await app.sql('select stamped_object_key from requests where id = $1', [deleted.requestID])).toEqual([{ stamped_object_key: null }]);
  });

  it('matches a metadata filter only within the account that computed it', async () => {
    const context = startScenario(app, 77);
    const a = await seedAccount(context);
    const b = await seedAccount(context);
    const metadata = { caller_ref: 'offer-4411' };
    const requestA = await seedRequest(context, a, { status: 'awaiting_signer', metadata });
    await seedRequest(context, b, { status: 'awaiting_signer', metadata });
    const [hmacA] = await app.vault.computeIndexHMACs(a.indexKey, [['metadata', 'caller_ref', 'offer-4411']]);
    const [hmacB] = await app.vault.computeIndexHMACs(b.indexKey, [['metadata', 'caller_ref', 'offer-4411']]);
    expect(hmacA).not.toBe(hmacB);
    const filter = async (hmac: string, entry: string | undefined) => app.callAs({
      role: 'pfp_app', apiKeyHMAC: hmac, text: 'select request_id from metadata_index where entry_hmac = $1', params: [entry],
    });
    expect((await filter(a.testKey.hmac, hmacA)).rows).toEqual([{ request_id: requestA.requestID }]);
    expect((await filter(a.testKey.hmac, hmacB)).rows).toEqual([]);
  });
});
