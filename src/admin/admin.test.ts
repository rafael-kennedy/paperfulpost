// The admin's work on the staff host and the production admin command:
// role grants, suspension through the account freeze, a staff cancel, legal
// holds, the bounded unmatched search, the refund_owed list, test accounts
// made through the vault, and the admin_ functions pfp_admin runs. Every
// action is refused to staff without the admin role.
import { execFile } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import {
  AUDIT_ACCOUNT_SETTING_CHANGED, AUDIT_LEDGER_ADJUSTED, AUDIT_STAFF_ACCOUNT_SUSPENDED, AUDIT_STAFF_ACCOUNT_UNSUSPENDED, AUDIT_STAFF_LEGAL_HOLD_RELEASED,
  AUDIT_STAFF_LEGAL_HOLD_SET, AUDIT_STAFF_REQUEST_BOUND, AUDIT_STAFF_ROLE_GRANTED, AUDIT_STAFF_ROLE_REVOKED, AUDIT_STAFF_SUBJECT_CLEARED,
  AUDIT_STAFF_TEST_ACCOUNT_CREATED, AUDIT_STAFF_UNMATCHED_REOPENED, AUDIT_STAFF_UNMATCHED_SEARCHED, AUDIT_TASK_REDRIVEN,
} from '@/audit/audit-shared';
import { createIntakeFixtures, STAFF } from '@/test-utils/create-intake-fixtures';
import { makePlainPDF } from '@/test-utils/make-documents';
import { useTestApp } from '@/test-utils/setup-app';
import { createTestClient } from '@/test-utils/test-client';

const app = useTestApp();
const { arrange, createStamped, callStaff, open, readRequest } = createIntakeFixtures(app);

const run = promisify(execFile);
const repoRoot = fileURLToPath(new URL('../..', import.meta.url));

async function auditRows(action: string): Promise<{ actor_kind: string; actor_id: string | null; subject_id: string; related_ids: Record<string, unknown> }[]> {
  return app.sql('select actor_kind, actor_id, subject_id, related_ids from audit_events where action = $1 order by at, id', [action]);
}

// An envelope whose scan matched nothing, now on the unmatched list.
async function openUnmatched(): Promise<string> {
  const intake = await open([makePlainPDF(2)]);
  const finished = await callStaff(STAFF.clerk, `/intakes/${intake}/finish`, {});
  expect(finished.body).toMatchObject({ outcome: 'unmatched' });
  return intake;
}

describe('admin', () => {
  it('grants and revokes staff roles for an admin only, never the admin\'s own admin role', async () => {
    const { staffIDs } = await arrange(801);
    expect(await callStaff(STAFF.clerk, '/admin/staff/grant', { email: 'new.member@example.com', role: 'staff' }))
      .toEqual({ status: 403, body: { error: 'ERR_STAFF_ROLE_REQUIRED' } });
    for (const [path, body] of [['revoke', { staff_id: staffIDs.get('colleague'), role: 'staff' }], ['clear_subject', { staff_id: staffIDs.get('colleague') }]] as const) {
      expect((await callStaff(STAFF.clerk, `/admin/staff/${path}`, body)).status, path).toBe(403);
    }
    const granted = await callStaff(STAFF.admin, '/admin/staff/grant', { email: 'New.Member@example.com', role: 'staff' });
    expect(granted.body).toMatchObject({ granted: true });
    const newID = String(granted.body['staff_id']);
    expect(await app.sql('select email, access_subject from staff where id = $1', [newID])).toEqual([{ email: 'new.member@example.com', access_subject: null }]);
    expect(await auditRows(AUDIT_STAFF_ROLE_GRANTED)).toEqual([
      { actor_kind: 'staff', actor_id: staffIDs.get('admin'), subject_id: newID, related_ids: { role: 'staff' } },
    ]);
    expect((await callStaff(STAFF.admin, '/admin/staff/grant', { email: 'new.member@example.com', role: 'staff' })).body).toEqual({ staff_id: newID, granted: false });

    expect((await callStaff(STAFF.admin, '/admin/staff/revoke', { staff_id: staffIDs.get('admin'), role: 'admin' })).body).toEqual({ error: 'ERR_INVALID_REQUEST' });
    expect((await callStaff(STAFF.admin, '/admin/staff/revoke', { staff_id: newID, role: 'staff' })).body).toEqual({ revoked: true });
    expect((await auditRows(AUDIT_STAFF_ROLE_REVOKED)).map((row) => [row.subject_id, row.related_ids])).toEqual([[newID, { role: 'staff' }]]);
    // A member whose GitHub account changed: the next sign-in binds again.
    const clerkID = staffIDs.get('clerk');
    expect((await callStaff(STAFF.admin, '/admin/staff/clear_subject', { staff_id: clerkID })).body).toEqual({ cleared: true });
    expect(await app.sql('select access_subject from staff where id = $1', [clerkID])).toEqual([{ access_subject: null }]);
    expect((await auditRows(AUDIT_STAFF_SUBJECT_CLEARED)).map((row) => row.subject_id)).toEqual([clerkID]);
    expect((await callStaff(STAFF.admin, '/admin/staff')).body['data']).toContainEqual({ staff_id: newID, email: 'new.member@example.com', bound: false, disabled: false, roles: [] });
  });

  it('suspends through the account freeze with a reason code, never clears a dispute hold, and gives pfp_staff no freeze function', async () => {
    const { account, staffIDs } = await arrange(802);
    const accountID = account.accountID;
    expect((await callStaff(STAFF.clerk, '/admin/accounts/suspend', { account_id: accountID, reason_code: 'fraud' })).status).toBe(403);
    expect((await callStaff(STAFF.admin, '/admin/accounts/suspend', { account_id: accountID, reason_code: 'free text' })).status).toBe(400);
    expect((await callStaff(STAFF.admin, '/admin/accounts/suspend', { account_id: accountID, reason_code: 'fraud' })).body).toEqual({ changed: true });
    expect(await app.sql('select reason, set_by from account_freezes where account_id = $1', [accountID]))
      .toEqual([{ reason: 'staff_suspension', set_by: `staff:${String(staffIDs.get('admin'))}` }]);
    expect((await auditRows(AUDIT_STAFF_ACCOUNT_SUSPENDED)).map((row) => row.related_ids)).toEqual([{ reason_code: 'fraud' }]);

    await app.sql(`select account_freeze($1, 'dispute', 'dp_synthetic_1')`, [accountID]);
    expect((await callStaff(STAFF.admin, '/admin/accounts/unsuspend', { account_id: accountID })).body).toEqual({ changed: true });
    expect(await auditRows(AUDIT_STAFF_ACCOUNT_UNSUSPENDED)).toHaveLength(1);
    expect(await app.sql('select reason from account_freezes where account_id = $1 and cleared_at is null', [accountID])).toEqual([{ reason: 'dispute' }]);
    expect((await callStaff(STAFF.admin, '/admin/accounts/unsuspend', { account_id: accountID })).body).toEqual({ changed: false });

    expect(await app.sql(`select has_function_privilege('pfp_staff', 'account_freeze(text, text, text)', 'execute') as freeze,
      has_function_privilege('pfp_staff', 'account_unfreeze(text, text, text)', 'execute') as unfreeze`)).toEqual([{ freeze: false, unfreeze: false }]);
  });

  it('cancels a request as staff with the fee refunded, and binds a request only through its own call', async () => {
    const { live } = await arrange(803);
    const stamped = await createStamped(live, 2);
    expect((await callStaff(STAFF.clerk, `/admin/requests/${stamped.id}/cancel`, {})).status).toBe(403);
    // The setting alone binds nothing for an admin's transaction.
    const forged = await app.callAs({
      role: 'pfp_staff', staffSubject: `local-dev:${STAFF.admin}`,
      text: `select set_config('pfp.staff_admin_request', $1, true), app_current_staff_request_id() as bound`, params: [stamped.id],
    });
    expect(forged.rows[0]?.['bound']).toBeNull();

    expect((await callStaff(STAFF.admin, `/admin/requests/${stamped.id}/cancel`, {})).body).toEqual({ canceled: true });
    expect((await auditRows(AUDIT_STAFF_REQUEST_BOUND)).map((row) => [row.subject_id, row.related_ids['purpose']])).toEqual([[stamped.id, 'cancel']]);
    expect(await readRequest(live, stamped.id)).toMatchObject({ status: 'canceled', status_detail: 'by_staff' });
    expect(await app.sql(`select count(*)::int as open from request_charges where request_id = $1 and state <> 'refunded'`, [stamped.id])).toEqual([{ open: 0 }]);
    expect(await app.sql(`select type from events where request_id = $1 and type = 'signature_request.canceled'`, [stamped.id])).toHaveLength(1);
    expect(await callStaff(STAFF.admin, `/admin/requests/${stamped.id}/cancel`, {})).toEqual({ status: 409, body: { error: 'ERR_REQUEST_NOT_CANCELABLE' } });
  });

  it('sets and releases a legal hold with a custody entry and a receipt addendum', async () => {
    const { account, test } = await arrange(804);
    await app.sql(`update accounts set features = array['traceability'] where id = $1`, [account.accountID]);
    const stamped = await createStamped(test, 2);
    expect((await test.post(`/v1/test_helpers/signature_requests/${stamped.id}/advance`, { json: { status: 'completed' } })).status).toBe(200);
    expect((await callStaff(STAFF.clerk, `/admin/requests/${stamped.id}/legal_hold`, { hold: true })).status).toBe(403);

    expect((await callStaff(STAFF.admin, `/admin/requests/${stamped.id}/legal_hold`, { hold: true })).body).toEqual({ changed: true });
    expect((await callStaff(STAFF.admin, `/admin/requests/${stamped.id}/legal_hold`, { hold: true })).body).toEqual({ changed: false });
    expect(await app.sql('select legal_hold from requests where id = $1', [stamped.id])).toEqual([{ legal_hold: true }]);
    expect((await auditRows(AUDIT_STAFF_LEGAL_HOLD_SET)).map((row) => row.subject_id)).toEqual([stamped.id]);
    const timeline = (await test.get(`/v1/signature_requests/${stamped.id}/custody_events`)).body;
    expect((timeline['events'] as { type: string }[]).at(-1)?.type).toBe('legal_hold.set');
    expect(timeline['receipt_addenda']).toHaveLength(1);

    expect((await callStaff(STAFF.admin, `/admin/requests/${stamped.id}/legal_hold`, { hold: false })).body).toEqual({ changed: true });
    expect(await app.sql('select legal_hold from requests where id = $1', [stamped.id])).toEqual([{ legal_hold: false }]);
    expect((await auditRows(AUDIT_STAFF_LEGAL_HOLD_RELEASED)).map((row) => row.subject_id)).toEqual([stamped.id]);
  });

  it('searches unmatched mail by exact name and page count, admin only, in one vault call, then sends it back to scan', async () => {
    const { live, otherLive } = await arrange(805);
    const mine = await createStamped(live, 2);
    const theirs = await createStamped(otherLive, 2);
    await createStamped(live, 3);
    // Right page count, but its caller sent no signer name.
    const nameless = await createStamped(live, 2);
    await app.sql('update requests set signer_name_sealed = null, name_hmac = null where id = $1', [nameless.id]);
    const intake = await openUnmatched();
    const search = { signer_name: 'Test Signer', page_count: 2 };

    expect((await callStaff(STAFF.clerk, '/admin/unmatched')).status).toBe(403);
    for (const [path, body] of [['search', search], ['claim', {}], ['reopen', {}]] as const) {
      expect((await callStaff(STAFF.clerk, `/admin/unmatched/${intake}/${path}`, body)).status, path).toBe(403);
    }
    expect((await callStaff(STAFF.admin, `/admin/unmatched/${intake}/search`, search)).body).toEqual({ error: 'ERR_STAFF_CLAIM_REQUIRED' });
    expect((await callStaff(STAFF.admin, '/admin/unmatched')).body['data']).toMatchObject([{ intake_id: intake, held: false }]);
    expect((await callStaff(STAFF.admin, `/admin/unmatched/${intake}/claim`, {})).body).toEqual({ claimed: true });

    const vaultPaths: string[] = [];
    app.setVaultInterceptor(async (pathname) => {
      vaultPaths.push(pathname);
    });
    const found = await callStaff(STAFF.admin, `/admin/unmatched/${intake}/search`, search);
    app.setVaultInterceptor(null);
    expect(vaultPaths).toEqual(['/index-hmacs/accounts']);
    expect(found.body['result']).toBe('searched');
    expect((found.body['matches'] as { request_id: string }[]).map((match) => match.request_id).sort()).toEqual([mine.id, theirs.id].sort());
    expect((await callStaff(STAFF.admin, `/admin/unmatched/${intake}/search`, { ...search, signer_name: 'Test Signe' })).body).toEqual({ result: 'searched', matches: [] });
    expect((await auditRows(AUDIT_STAFF_UNMATCHED_SEARCHED)).every((row) => row.subject_id === intake)).toBe(true);

    // The admin sees the envelope's upload, not a derived view.
    expect((await callStaff(STAFF.admin, `/intakes/${intake}/view`, { scan_page: 1, kind: 'upload' })).status).toBe(200);
    expect((await callStaff(STAFF.admin, `/intakes/${intake}/view`, { scan_page: 1, kind: 'stamped' })).status).toBe(404);

    expect((await callStaff(STAFF.admin, `/admin/unmatched/${intake}/reopen`, {})).body).toEqual({ reopened: true });
    expect((await auditRows(AUDIT_STAFF_UNMATCHED_REOPENED)).map((row) => row.subject_id)).toEqual([intake]);
    expect((await callStaff(STAFF.clerk, `/intakes/${intake}/claim`, {})).body).toMatchObject({ step: 'scan' });
  });

  it('answers too_many_candidates past 200 accounts and searches none of them', async () => {
    const { live } = await arrange(806);
    const stamped = await createStamped(live, 2);
    await app.sql(`insert into accounts (id, name, index_key_wrapped, created_at)
      select 'acct_bulk' || g, 'Bulk', a.index_key_wrapped, a.created_at from accounts a, generate_series(1, 200) g
      where a.id = (select account_id from requests where id = $1)`, [stamped.id]);
    await app.sql(`insert into files select (jsonb_populate_record(null::files, to_jsonb(f) || jsonb_build_object(
        'id', f.id || 'bulk' || g, 'account_id', 'acct_bulk' || g, 'object_key', f.object_key || '-bulk' || g))).*
      from files f join requests r on r.file_id = f.id, generate_series(1, 200) g where r.id = $1`, [stamped.id]);
    await app.sql(`insert into requests select (jsonb_populate_record(null::requests, to_jsonb(r) || jsonb_build_object(
        'id', 'sr_bulk' || g, 'account_id', 'acct_bulk' || g, 'file_id', r.file_id || 'bulk' || g,
        'signer_token_hmac', null, 'signer_link_hmac', null, 'pdf_token_hmac', null))).*
      from requests r, generate_series(1, 200) g where r.id = $1`, [stamped.id]);
    const intake = await openUnmatched();
    await callStaff(STAFF.admin, `/admin/unmatched/${intake}/claim`, {});
    const vaultPaths: string[] = [];
    app.setVaultInterceptor(async (pathname) => {
      vaultPaths.push(pathname);
    });
    expect((await callStaff(STAFF.admin, `/admin/unmatched/${intake}/search`, { signer_name: 'Test Signer', page_count: 2 })).body)
      .toEqual({ result: 'too_many_candidates' });
    app.setVaultInterceptor(null);
    expect(vaultPaths).toEqual([]);
  });

  it('lists live refund_owed entries for an admin only', async () => {
    const { account } = await arrange(807);
    await app.sql(`select ledger_append($1, 'live', 'refund_owed', -2500, null, null, 're_synthetic_owed', null)`, [account.accountID]);
    await app.sql(`select ledger_append($1, 'test', 'refund_owed', -100, null, null, 're_synthetic_test', null)`, [account.accountID]);
    expect((await callStaff(STAFF.clerk, '/admin/refunds_owed')).status).toBe(403);
    expect((await callStaff(STAFF.admin, '/admin/refunds_owed')).body['data']).toMatchObject([
      { account_id: account.accountID, amount_cents: -2500, refund_id: 're_synthetic_owed' },
    ]);
  });

  it('creates a test account through the vault with a working test key, for an admin only', async () => {
    await arrange(808);
    expect((await callStaff(STAFF.clerk, '/admin/test_accounts', { name: 'Smoke' })).status).toBe(403);
    const vaultPaths: string[] = [];
    app.setVaultInterceptor(async (pathname) => {
      vaultPaths.push(pathname);
    });
    const created = await callStaff(STAFF.admin, '/admin/test_accounts', { name: 'Smoke' });
    app.setVaultInterceptor(null);
    expect(created.status).toBe(201);
    expect(vaultPaths).toEqual(['/account-index-keys']);
    const key = String(created.body['api_key']);
    expect(key).toMatch(/^pfp_test_/u);
    // The key works, and a request's signer name HMAC needs the wrapped index key.
    expect((await createStamped(createTestClient(app, key), 1)).id).toMatch(/^sr_/u);
    expect(await app.sql('select count(*)::int as keys from api_keys where account_id = $1', [created.body['account_id']])).toEqual([{ keys: 1 }]);
    expect((await auditRows(AUDIT_STAFF_TEST_ACCOUNT_CREATED)).map((row) => row.subject_id)).toEqual([created.body['account_id']]);
  });

  it('sets features and writes adjustments as pfp_admin, one row and one audit event each, and no request role can', async () => {
    const { account } = await arrange(809);
    const feature = await app.callAs({ role: 'pfp_admin', commit: true, text: `select admin_set_account_feature($1, 'email_delivery', true)`, params: [account.accountID] });
    expect(feature.code).toBeNull();
    expect(await app.sql('select features from accounts where id = $1', [account.accountID])).toEqual([{ features: ['email_delivery'] }]);
    expect((await auditRows(AUDIT_ACCOUNT_SETTING_CHANGED)).filter((row) => row.actor_kind === 'admin')).toHaveLength(1);

    const before = await app.sql<{ entries: number }>(`select count(*)::int as entries from ledger_entries where account_id = $1`, [account.accountID]);
    const adjusted = await app.callAs({ role: 'pfp_admin', commit: true, text: `select * from admin_ledger_adjustment($1, 'live', -300, 'billing_error')`, params: [account.accountID] });
    expect(adjusted.code).toBeNull();
    expect(adjusted.rows[0]?.['close_task_id']).toBeNull();
    expect(await app.sql(`select kind, cents, reason from ledger_entries where id = $1`, [adjusted.rows[0]?.['entry_id']]))
      .toEqual([{ kind: 'adjustment', cents: -300, reason: 'billing_error' }]);
    expect(await app.sql<{ entries: number }>(`select count(*)::int as entries from ledger_entries where account_id = $1`, [account.accountID]))
      .toEqual([{ entries: (before[0]?.entries ?? 0) + 1 }]);
    expect((await auditRows(AUDIT_LEDGER_ADJUSTED)).map((row) => [row.actor_kind, row.related_ids])).toEqual([['admin', { reason_code: 'billing_error' }]]);
    expect((await app.callAs({ role: 'pfp_admin', text: `select admin_ledger_adjustment($1, 'live', 300, 'because')`, params: [account.accountID] })).code).toBe('ERR_SETTING_INVALID');

    for (const role of ['pfp_staff', 'pfp_app']) {
      expect(await app.sql(`select has_function_privilege($1, 'admin_set_account_feature(text, text, boolean)', 'execute') as feature,
        has_function_privilege($1, 'admin_ledger_adjustment(text, text, integer, text)', 'execute') as ledger`, [role])).toEqual([{ feature: false, ledger: false }]);
    }
  });

  it('answers the close task an adjustment to a closed account asks for, and re-drives a dispatched task for the sweep', async () => {
    const { account } = await arrange(810);
    await app.sql(`update accounts set close_state = 'closed', closing_at = now(), closed_at = now() where id = $1`, [account.accountID]);
    const adjusted = await app.callAs({ role: 'pfp_admin', commit: true, text: `select * from admin_ledger_adjustment($1, 'live', 500, 'goodwill')`, params: [account.accountID] });
    expect(adjusted.code).toBeNull();
    const taskID = adjusted.rows[0]?.['close_task_id'];
    expect(await app.sql('select task, subject_id from task_outbox where id = $1', [taskID])).toEqual([{ task: 'close_account', subject_id: account.accountID }]);

    // Received, then dead-lettered: the sweep no longer sends it, until a re-drive.
    await app.sql('update task_outbox set dispatched_at = now() where id = $1', [taskID]);
    const pending = async () => (await app.callAs({ role: 'pfp_provider', commit: true, text: 'select task_id from task_outbox_pending(10)' })).rows.map((row) => row['task_id']);
    expect(await pending()).toEqual([]);
    const redriven = await app.callAs({ role: 'pfp_admin', commit: true, text: `select admin_task_redrive('close_account', $1) as id`, params: [account.accountID] });
    expect(redriven.rows).toEqual([{ id: taskID }]);
    expect(await pending()).toEqual([taskID]);
    expect((await auditRows(AUDIT_TASK_REDRIVEN)).map((row) => [row.actor_kind, row.subject_id])).toEqual([['admin', taskID]]);
    expect((await app.callAs({ role: 'pfp_admin', text: `select admin_task_redrive('send_letter', 'sr_none') as id` })).rows).toEqual([{ id: null }]);
    expect((await app.callAs({ role: 'pfp_admin', text: `select admin_task_redrive('other', $1)`, params: [account.accountID] })).code).toBe('ERR_SETTING_INVALID');
  });

  it('refuses account and key creation with --production before connecting, and a non-local host without it', async () => {
    const admin = async (args: readonly string[], env: Record<string, string>) =>
      run('node', ['--import', './scripts/register-alias.mjs', 'scripts/admin.ts', ...args], { cwd: repoRoot, env: { ...process.env, ...env } })
        .then(() => ({ code: 0, stderr: '' }), (error: unknown) => z.object({ code: z.number(), stderr: z.string() }).parse(error));
    const unreachable = 'postgres://pfp_admin_login:unused@127.0.0.1:1/unused';
    for (const command of [['account:create', 'Smoke'], ['key:create', 'acct_synthetic']]) {
      // As on the owner's machine, where none of the CI or agent markers is set.
      const owner = { PFP_ADMIN_URL: unreachable, CI: '', GITHUB_ACTIONS: '', CLAUDECODE: '' };
      expect(await admin([...command, '--production'], owner)).toEqual({ code: 1, stderr: expect.stringContaining('is local only') as unknown });
    }
    expect(await admin(['feature:set', 'acct_synthetic', 'traceability', 'on'], { LOCAL_POSTGRES_URL: 'postgres://u:p@db.example.com/x' }))
      .toEqual({ code: 1, stderr: expect.stringContaining('Refusing db.example.com') as unknown });
  });
});
