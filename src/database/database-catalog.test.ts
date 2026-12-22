// Breakage alarms for the database's access rules: every privilege a
// request role holds is listed here or in function-grants.json, so a new
// table, grant or function fails until someone looks at it.
import { readFile, writeFile } from 'node:fs/promises';
import { describe, expect, it } from 'vitest';
import { useTestApp } from '@/test-utils/setup-app';
import { DEFINITION_FILES } from '@/database/apply-database';

const app = useTestApp();

const REQUEST_ROLES = ['pfp_app', 'pfp_public', 'pfp_queue_webhooks', 'pfp_admin_dev', 'pfp_admin', 'pfp_intake_dev', 'pfp_purge', 'pfp_auth', 'pfp_provider', 'pfp_staff', 'pfp_deadlines'];
const ROLES_PARAM = `{${REQUEST_ROLES.join(',')}}`;

const ISOLATION = '((account_id = app_current_account_id()) AND (mode = app_current_mode()))';

// Table writes a request role may make without a definer function. pfp_app
// writes caller data directly, held to its own account and mode by RLS.
// Every events column but transaction_id, which is always its default (the
// writing transaction's ID, which orders the event log).
const EVENT_INSERT_COLUMNS = ['api_version', 'account_id', 'created_at', 'id', 'mode', 'object_id', 'request_id', 'snapshot_sealed', 'type'];

const DIRECT_WRITE_ALLOWLIST = [
  'pfp_app DELETE idempotency_keys', 'pfp_app DELETE metadata_index',
  'pfp_app INSERT event_outbox', ...EVENT_INSERT_COLUMNS.map((column) => `pfp_app INSERT events.${column}`), 'pfp_app INSERT files', 'pfp_app INSERT idempotency_keys',
  'pfp_app INSERT metadata_index', 'pfp_app INSERT page_codes', 'pfp_app INSERT request_charges', 'pfp_app INSERT request_logs',
  'pfp_app INSERT requests', 'pfp_app INSERT signature_fields', 'pfp_app INSERT task_outbox', 'pfp_app INSERT webhook_endpoints',
  'pfp_app UPDATE files', 'pfp_app UPDATE idempotency_keys', 'pfp_app UPDATE request_charges', 'pfp_app UPDATE requests',
  'pfp_app UPDATE webhook_endpoints',
  // Rows past their 7 years only, by its policies (retention-functions.sql).
  'pfp_purge DELETE audit_events', 'pfp_purge DELETE custody_events', 'pfp_purge DELETE ledger_entries',
  // The staff intake, held by its policies to the one request of its
  // claimed intake that staff_request_bind bound: the shared transition's
  // writes, with the derived scan as the result.
  'pfp_staff INSERT event_outbox', ...EVENT_INSERT_COLUMNS.map((column) => `pfp_staff INSERT events.${column}`), 'pfp_staff UPDATE request_charges',
  ...['canceled_at', 'completed_at', 'outcome', 'pdf_token_hmac', 'received_at', 'result_scan_file_id', 'signer_link_hmac', 'signer_token_hmac',
    'status', 'status_detail', 'updated_at'].map((column) => `pfp_staff UPDATE requests.${column}`),
  // The Stripe webhook, held by its policies to the account and mode of
  // the one top-up its stripe_* function bound: balance.low events.
  'pfp_provider INSERT event_outbox', ...EVENT_INSERT_COLUMNS.map((column) => `pfp_provider INSERT events.${column}`),
  // Lob's letter task and webhook, held by their policies to the one mailed
  // request lob_request_bind bound: the shared transition's writes.
  'pfp_provider UPDATE request_charges',
  ...['canceled_at', 'completed_at', 'outcome', 'pdf_token_hmac', 'received_at', 'signer_link_hmac', 'signer_token_hmac',
    'status', 'status_detail', 'updated_at'].map((column) => `pfp_provider UPDATE requests.${column}`),
  // The deadlines pass, held by its policies to the one due request
  // deadline_request_bind bound: the shared transition's writes.
  'pfp_deadlines INSERT event_outbox', ...EVENT_INSERT_COLUMNS.map((column) => `pfp_deadlines INSERT events.${column}`), 'pfp_deadlines INSERT postal_events', 'pfp_deadlines UPDATE request_charges',
  ...['canceled_at', 'completed_at', 'outcome', 'pdf_token_hmac', 'received_at', 'signer_link_hmac', 'signer_token_hmac',
    'status', 'status_detail', 'updated_at'].map((column) => `pfp_deadlines UPDATE requests.${column}`),
];

// app_ helpers a request role may call directly: the identity reads its
// policies and the dashboard's session check use.
const HELPER_GRANTS: Record<string, string> = {
  app_current_account_id: 'pfp_app',
  app_current_account_user_id: 'pfp_app',
  app_current_deadline_request_account_id: 'pfp_deadlines',
  app_current_deadline_request_id: 'pfp_deadlines',
  app_current_deadline_request_mode: 'pfp_deadlines',
  app_current_api_key_id: 'pfp_app',
  app_current_mode: 'pfp_app',
  app_current_provider_account_id: 'pfp_provider',
  app_current_provider_mode: 'pfp_provider',
  app_current_provider_request_account_id: 'pfp_provider',
  app_current_provider_request_id: 'pfp_provider',
  app_current_provider_request_mode: 'pfp_provider',
  app_current_session_id: 'pfp_app',
  app_current_staff_request_account_id: 'pfp_staff',
  app_current_staff_request_id: 'pfp_staff',
  app_current_staff_request_mode: 'pfp_staff',
  app_custody_purge_due: 'pfp_purge',
  app_ledger_purge_due: 'pfp_purge',
  app_live_mode_enabled: 'pfp_app',
  app_now: 'pfp_app,pfp_deadlines,pfp_provider,pfp_purge,pfp_staff',
};

// The staff_* definer functions that may skip app_require_staff_role, each
// with its own narrower rule: binding only an unbound, enabled row whose
// email matches; recording a sign-in only for a bound, enabled row; and
// writing only the refusal audit event.
const STAFF_ROLE_CHECK_EXEMPT = ['staff_bind_subject', 'staff_record_access_refused', 'staff_record_sign_in'];

const STAFF_FUNCTIONS_WITHOUT_ROLE_CHECK = `
  select p.proname as name from pg_proc p join pg_namespace n on n.oid = p.pronamespace
  where n.nspname = 'public' and p.proname like 'staff\\_%' and p.prosrc not like '%app_require_staff_role(%' order by 1`;

describe('database catalog', () => {
  it('forces row level security on every table', async () => {
    const rows = await app.sql<{ name: string }>(`
      select c.relname as name from pg_class c join pg_namespace n on n.oid = c.relnamespace
      where c.relkind = 'r' and n.nspname = 'public' and c.relname <> '__migrations'
        and not (c.relrowsecurity and c.relforcerowsecurity)`);
    expect(rows).toEqual([]);
  });

  it('gives every account-and-mode table exactly the isolation policy for pfp_app', async () => {
    const scoped = await app.sql<{ name: string }>(`
      select table_name as name from information_schema.columns
      where table_schema = 'public' and column_name in ('account_id', 'mode')
      group by table_name having count(*) = 2 order by 1`);
    const policies = await app.sql<{ name: string; qual: string; check: string; cmd: string }>(`
      select tablename as name, qual, with_check as check, cmd from pg_policies
      where schemaname = 'public' and 'pfp_app' = any(roles) order by 1`);
    // audit_events carries account and mode for evidence, and pfp_app reads none of it.
    const expected = scoped.map((row) => row.name).filter((name) => name !== 'audit_events');
    expect(expected.length).toBeGreaterThan(12);
    const byTable = new Map(policies.map((row) => [row.name, row]));
    expect(expected.filter((name) => {
      const policy = byTable.get(name);
      return policy?.cmd !== 'ALL' || policy.qual !== ISOLATION || policy.check !== ISOLATION;
    })).toEqual([]);
    // The only other pfp_app policies: its own account row, user and
    // acceptances (no mode), and the public price list and legal documents.
    expect(policies.filter((row) => !expected.includes(row.name)).map((row) => `${row.name} ${row.cmd} ${row.qual}`)).toEqual([
      'account_users SELECT (account_id = app_current_account_id())',
      'accounts SELECT (id = app_current_account_id())',
      'legal_acceptances SELECT (account_id = app_current_account_id())',
      'legal_documents SELECT true',
      'price_list SELECT true',
    ]);
  });

  it('lets no request role or its login create temporary objects', async () => {
    const rows = await app.sql<{ name: string }>(`
      select rolname as name from pg_roles
      where (rolname = any($1::text[]) or rolname like 'pfp\\_%\\_login') and has_database_privilege(oid, current_database(), 'TEMPORARY')
      order by 1`, [ROLES_PARAM]);
    expect(rows).toEqual([]);
    expect((await app.sql<{ count: number }>(`select count(*)::int as count from pg_roles where rolname like 'pfp\\_%\\_login'`))[0]?.count).toBeGreaterThan(0);
  });

  it('grants no function to PUBLIC and app_ helpers only as listed', async () => {
    const publicGrants = await app.sql<{ name: string }>(`
      select p.proname as name from pg_proc p join pg_namespace n on n.oid = p.pronamespace
      where n.nspname = 'public' and p.prokind = 'f'
        and (p.proacl is null or exists (select 1 from aclexplode(p.proacl) a where a.grantee = 0 and a.privilege_type = 'EXECUTE'))`);
    expect(publicGrants).toEqual([]);
    const helperGrants = await app.sql<{ name: string; roles: string }>(`
      select p.proname as name, string_agg(r.rolname, ',' order by r.rolname) as roles from pg_proc p join pg_namespace n on n.oid = p.pronamespace
      cross join lateral aclexplode(p.proacl) a join pg_roles r on r.oid = a.grantee
      where n.nspname = 'public' and p.proname like 'app\\_%' and r.rolname = any($1::text[])
      group by p.proname`, [ROLES_PARAM]);
    expect(Object.fromEntries(helperGrants.map((row) => [row.name, row.roles]))).toEqual(HELPER_GRANTS);
  });

  it('grants each entry function to the roles recorded in function-grants.json', async () => {
    // Regenerate with UPDATE_FUNCTION_GRANTS=1 and review the diff.
    const rows = await app.sql<{ name: string; roles: string }>(`
      select p.proname as name, string_agg(distinct r.rolname, ',' order by r.rolname) as roles from pg_proc p
      join pg_namespace n on n.oid = p.pronamespace
      cross join lateral aclexplode(p.proacl) a join pg_roles r on r.oid = a.grantee
      where n.nspname = 'public' and p.proname not like 'app\\_%' and r.rolname = any($1::text[])
      group by p.proname order by p.proname`, [ROLES_PARAM]);
    const actual = Object.fromEntries(rows.map((row) => [row.name, row.roles]));
    const file = new URL('./function-grants.json', import.meta.url);
    if (process.env['UPDATE_FUNCTION_GRANTS'] === '1') {
      await writeFile(file, `${JSON.stringify(actual, null, 2)}\n`);
    }
    expect(actual).toEqual(JSON.parse(await readFile(file, 'utf8')));
  });

  it('makes every staff_ function check a role, except the three sign-in functions', async () => {
    expect((await app.sql<{ name: string }>(STAFF_FUNCTIONS_WITHOUT_ROLE_CHECK)).map((row) => row.name)).toEqual(STAFF_ROLE_CHECK_EXEMPT);
    // A fourth without the call is caught.
    await app.sql('begin');
    try {
      await app.sql(`create function staff_unchecked_probe() returns int language sql as 'select 1'`);
      expect((await app.sql<{ name: string }>(STAFF_FUNCTIONS_WITHOUT_ROLE_CHECK)).map((row) => row.name)).toContain('staff_unchecked_probe');
    } finally {
      await app.sql('rollback');
    }
  });

  it('lets pfp_staff execute only staff_ functions and the shared transition\'s, and reach only the transition\'s tables', async () => {
    const functions = await app.sql<{ name: string }>(`
      select distinct p.proname as name from pg_proc p join pg_namespace n on n.oid = p.pronamespace
      where n.nspname = 'public' and has_function_privilege('pfp_staff', p.oid, 'execute') and p.proname not like 'staff\\_%' order by 1`);
    expect(functions.map((row) => row.name)).toEqual([
      'app_current_staff_request_account_id', 'app_current_staff_request_id', 'app_current_staff_request_mode', 'app_now', 'custody_append',
      'retention_request_next_due',
    ]);
    const tables = await app.sql<{ name: string }>(`
      select c.relname as name from pg_class c join pg_namespace n on n.oid = c.relnamespace
      where n.nspname = 'public' and c.relkind = 'r'
        and has_any_column_privilege('pfp_staff', c.oid, 'select, insert, update, references') order by 1`);
    expect(tables.map((row) => row.name)).toEqual(['attestations', 'event_outbox', 'events', 'originals', 'outbound_events', 'receipts', 'request_charges', 'requests', 'signature_fields']);
  });

  it('runs every security definer function as definer_owner with a pinned search_path', async () => {
    const rows = await app.sql<{ name: string }>(`
      select p.proname as name from pg_proc p join pg_namespace n on n.oid = p.pronamespace
      where n.nspname = 'public' and p.prosecdef
        and (pg_get_userbyid(p.proowner) <> 'definer_owner'
          or not exists (select 1 from unnest(coalesce(p.proconfig, '{}')) c where c like 'search_path=%'))`);
    expect(rows).toEqual([]);
  });

  it('defines every security definer function exactly once, in a registered file', async () => {
    const definedIn = new Map<string, string[]>();
    for (const file of DEFINITION_FILES) {
      const text = await readFile(new URL(`../../${file}`, import.meta.url), 'utf8');
      for (const match of text.matchAll(/create or replace function\s+(?:public\.)?([a-z_0-9]+)\s*\(/giu)) {
        const name = match[1] ?? '';
        definedIn.set(name, [...(definedIn.get(name) ?? []), file]);
      }
    }
    const definers = await app.sql<{ name: string }>(`
      select distinct p.proname as name from pg_proc p join pg_namespace n on n.oid = p.pronamespace
      where n.nspname = 'public' and p.prosecdef order by 1`);
    expect(definers.filter((row) => definedIn.get(row.name)?.length !== 1).map((row) => `${row.name}: ${String(definedIn.get(row.name) ?? 'nowhere')}`)).toEqual([]);
  });

  it('allows direct table writes only on the allowlist', async () => {
    const tableWrites = await app.sql<{ grant: string }>(`
      select r.rolname || ' ' || a.privilege_type || ' ' || c.relname as grant
      from pg_class c join pg_namespace n on n.oid = c.relnamespace
      cross join lateral aclexplode(c.relacl) a join pg_roles r on r.oid = a.grantee
      where n.nspname = 'public' and a.privilege_type in ('INSERT', 'UPDATE', 'DELETE', 'TRUNCATE')
        and r.rolname = any($1::text[])`, [ROLES_PARAM]);
    const columnWrites = await app.sql<{ grant: string }>(`
      select grantee || ' ' || privilege_type || ' ' || table_name || '.' || column_name as grant
      from information_schema.column_privileges
      where table_schema = 'public' and privilege_type in ('INSERT', 'UPDATE')
        and grantee = any($1::text[])
        and not exists (select 1 from information_schema.table_privileges t where t.grantee = column_privileges.grantee
          and t.table_name = column_privileges.table_name and t.privilege_type = column_privileges.privilege_type)`, [ROLES_PARAM]);
    expect([...tableWrites, ...columnWrites].map((row) => row.grant).sort()).toEqual([...DIRECT_WRITE_ALLOWLIST].sort());
  });

  it('never lets a request role read a key, token or recovery code HMAC, a password hash, an MFA secret or a wrapped endpoint secret', async () => {
    // pfp_auth is left out: the auth Worker reads its credentials, through
    // definer functions only (it has no table grant at all).
    const readable = await app.sql<{ grant: string }>(`
      select r.role || ' ' || c.table_name || '.' || c.column_name as grant
      from information_schema.columns c
      cross join (values ('pfp_app'), ('pfp_public'), ('pfp_queue_webhooks'), ('pfp_provider'), ('pfp_staff'), ('pfp_deadlines')) r(role)
      where c.table_schema = 'public' and c.column_name in ('key_hmac', 'signer_token_hmac', 'signer_link_hmac', 'pdf_token_hmac', 'secret_wrapped',
          'previous_secret_wrapped', 'token_hmac', 'password_hash', 'mfa_secret_sealed', 'mfa_last_step', 'recovery_code_hmacs', 'pending_email_sealed')
        and has_column_privilege(r.role, format('public.%I', c.table_name), c.column_name, 'select')`);
    expect(readable).toEqual([]);
  });

  it('lets no role update the custody chain or the audit log, and only pfp_purge delete from them', async () => {
    const rows = await app.sql<{ grant: string }>(`
      select r.rolname || ' ' || a.privilege_type || ' ' || c.relname as grant from pg_class c
      cross join lateral aclexplode(c.relacl) a join pg_roles r on r.oid = a.grantee
      where c.relname in ('audit_events', 'custody_events') and a.privilege_type in ('UPDATE', 'DELETE', 'TRUNCATE')
        and r.rolname <> (select rolname from pg_roles where oid = c.relowner) order by 1`);
    expect(rows.map((row) => row.grant)).toEqual(['pfp_purge DELETE audit_events', 'pfp_purge DELETE custody_events']);
  });

  it('lets no role update a ledger entry, and only pfp_purge delete one, the table owner included', async () => {
    const grants = await app.sql<{ grant: string }>(`
      select r.rolname || ' ' || a.privilege_type as grant from pg_class c
      cross join lateral aclexplode(c.relacl) a join pg_roles r on r.oid = a.grantee
      where c.relname = 'ledger_entries' and a.privilege_type in ('UPDATE', 'DELETE', 'TRUNCATE')
        and r.rolname <> (select rolname from pg_roles where oid = c.relowner)`);
    expect(grants).toEqual([{ grant: 'pfp_purge DELETE' }]);
    const [account] = await app.sql<{ id: string }>(`insert into accounts (id, name, index_key_wrapped) values ('acct_ledgerowner01', 'Ledger Test Co', 'k') returning id`);
    await app.sql(`select ledger_append($1, 'test', 'adjustment', 100, null, null, null, 'goodwill_credit')`, [account?.id]);
    // The owner (a superuser here) is stopped by the trigger.
    await expect(app.sql('update ledger_entries set cents = 1')).rejects.toThrow(/ERR_INTERNAL/u);
    await expect(app.sql('delete from ledger_entries')).rejects.toThrow(/ERR_INTERNAL/u);
  });
});
