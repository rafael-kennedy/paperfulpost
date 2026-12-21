// Account isolation and identity: identity
// comes only from the pfp.api_key HMAC, and every row pfp_app can read or
// write is held to that key's account and mode. Adapted from OnlyHuman's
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
import { accountUsersTable } from '@/auth/auth-schema';
import { generateAccountUser } from '@/auth/generate-account-user';
import { accountBalancesTable, ledgerEntriesTable } from '@/billing/billing-schema';
import { generateAccountBalance } from '@/billing/generate-account-balance';
import { generateLedgerEntry } from '@/billing/generate-ledger-entry';
import { legalAcceptancesTable, legalDocumentsTable } from '@/legal/legal-schema';
import { generateLegalAcceptance } from '@/legal/generate-legal-acceptance';
import { generateLegalDocument } from '@/legal/generate-legal-document';
import { outboundEventsTable } from '@/mail/mail-schema';
import { generateOutboundEvent } from '@/mail/generate-outbound-event';
import { topUpsTable } from '@/payments/payments-schema';
import { generateTopUp } from '@/payments/generate-top-up';
import { taskOutboxTable } from '@/tasks/tasks-schema';
import { generateTaskRow } from '@/tasks/generate-task-row';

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
  await insertGeneratedRow(context.sql, taskOutboxTable, generateTaskRow({ ...owner, requestID: request.requestID }, context.rng));
  return request.requestID;
}

// The account_id tables without a mode: the account's user and its legal
// acceptances.
async function fillAccount(context: ScenarioContext, account: SeededAccount): Promise<void> {
  const user = generateAccountUser({ accountID: account.accountID }, context.rng);
  await insertGeneratedRow(context.sql, accountUsersTable, user);
  const document = generateLegalDocument({}, context.rng);
  await insertGeneratedRow(context.sql, legalDocumentsTable, document);
  await insertGeneratedRow(context.sql, legalAcceptancesTable, generateLegalAcceptance({ accountID: account.accountID, userID: user.id, documentID: document.id }, context.rng));
}

async function arrangeTwoAccounts() {
  const context = startScenario(app, 4242);
  const a = await seedAccount(context);
  const b = await seedAccount(context);
  const liveKeyA = await seedAPIKey(context, a, 'live');
  await fillAccount(context, a);
  await fillAccount(context, b);
  const requestA = await fillMode(context, a, 'test');
  await fillMode(context, a, 'live');
  const requestB = await fillMode(context, b, 'test');
  // A custody chain for A's request, appended as A's own key.
  const appended = await app.callAs({ role: 'pfp_app', apiKeyHMAC: a.testKey.hmac, commit: true, text: `select custody_append($1, 'request.created', '{}'::jsonb)`, params: [requestA] });
  expect(appended.code).toBeNull();
  return { context, a, b, liveKeyA, requestA, requestB };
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

// count(*) needs select on any one column, so column-granted tables count
// too. A permission error is -1, which every caller treats as a failure.
async function countVisible(apiKeyHMAC: string, table: string, where = 'true'): Promise<number> {
  const outcome = await app.callAs({ role: 'pfp_app', apiKeyHMAC, text: `select count(*)::int as n from ${table} where ${where}` });
  if (outcome.code !== null) return -1;
  return Number(outcome.rows[0]?.['n']);
}

describe('identity and account isolation', () => {
  it('shows a test key only its own account and test mode in every table pfp_app can read', async () => {
    const world = await arrangeTwoAccounts();
    const tables = await listScopedTables();
    expect(tables).toEqual(expect.arrayContaining(['api_keys', 'webhook_endpoints', 'requests']));
    const leaks: string[] = [];
    for (const table of tables) {
      const ownKey = table === 'accounts' ? 'id' : 'account_id';
      const own = await countVisible(world.a.testKey.hmac, table);
      if (own <= 0) leaks.push(`${table}: account A sees none of its own rows (${String(own)})`);
      const foreign = await countVisible(world.a.testKey.hmac, table, `${ownKey} <> '${world.a.accountID}'`);
      if (foreign !== 0) leaks.push(`${table}: account A sees ${String(foreign)} rows of another account`);
      const otherMode = MODELESS.includes(table) ? 0 : await countVisible(world.a.testKey.hmac, table, `mode <> 'test'`);
      if (otherMode !== 0) leaks.push(`${table}: A's test key sees ${String(otherMode)} live rows`);
      const fromB = await countVisible(world.b.testKey.hmac, table, `${ownKey} = '${world.a.accountID}'`);
      if (fromB !== 0) leaks.push(`${table}: account B sees ${String(fromB)} of A's rows`);
    }
    expect(leaks).toEqual([]);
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
    expect(functions.map((row) => row.name)).toEqual(['custody_append', 'event_resend', 'ledger_append', 'request_delete_data', 'request_object_removed', 'spend_counter_take']);
    // Ledger and spend counters: only the key's own account and mode.
    const charge = async (hmac: string, accountID: string, mode: string, requestID: string) => app.callAs({
      role: 'pfp_app', apiKeyHMAC: hmac, text: `select * from ledger_append($1, $2, 'charge', -200, $3, null, null, null)`, params: [accountID, mode, requestID],
    });
    expect((await charge(world.b.testKey.hmac, world.a.accountID, 'test', world.requestA)).code).toBe('ERR_NOT_FOUND');
    expect((await charge(world.a.testKey.hmac, world.a.accountID, 'test', world.requestB)).code).toBe('ERR_NOT_FOUND');
    expect((await charge(world.a.testKey.hmac, world.a.accountID, 'live', world.requestA)).code).toBe('ERR_NOT_FOUND');
    expect((await charge(world.a.testKey.hmac, world.a.accountID, 'test', world.requestA)).code).toBeNull();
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
    const deleteData = async (hmac: string, requestID: string) => app.callAs({
      role: 'pfp_app', apiKeyHMAC: hmac, text: 'select * from request_delete_data($1)', params: [requestID],
    });
    expect((await deleteData(world.b.testKey.hmac, world.requestA)).code).toBe('ERR_NOT_FOUND');
    expect((await deleteData(world.a.testKey.hmac, world.requestB)).code).toBe('ERR_NOT_FOUND');
    // A's own key reaches its request, which is still open.
    expect((await deleteData(world.a.testKey.hmac, world.requestA)).code).toBe('ERR_REQUEST_OPEN');
    // Forgetting a removed object: only for the caller's own request whose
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
