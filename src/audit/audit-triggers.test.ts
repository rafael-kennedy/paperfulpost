// Plan 0002 Tests, Data handling (R1-16): key create and revoke, endpoint
// create, update and delete, secret issue, link rotation, data deletion and
// setting changes each write their audit row, with IDs only and the actor
// derived by the database. The rows come from triggers, so unit 2's routes
// cannot skip them.
import { describe, expect, it } from 'vitest';
import {
  AUDIT_ACCOUNT_SETTING_CHANGED, AUDIT_API_KEY_CREATED, AUDIT_API_KEY_REVOKED, AUDIT_REQUEST_DATA_DELETED, AUDIT_SIGNER_LINK_ROTATED,
  AUDIT_WEBHOOK_ENDPOINT_CREATED, AUDIT_WEBHOOK_ENDPOINT_DELETED, AUDIT_WEBHOOK_ENDPOINT_UPDATED, AUDIT_WEBHOOK_SECRET_ISSUED,
} from '@/audit/audit-shared';
import { seedAccount, seedRequest } from '@/seed/scenarios/scenario-builders';
import { useTestApp } from '@/test-utils/setup-app';
import { startScenario } from '@/test-utils/scenario';

const app = useTestApp();

type AuditRow = { action: string; actor_kind: string; actor_id: string | null; subject_id: string; account_id: string | null; related_ids: unknown };

async function auditIDs(): Promise<string[]> {
  return (await app.sql<{ id: string }>('select id from audit_events')).map((row) => row.id);
}

async function auditSince(seen: string[]): Promise<AuditRow[]> {
  return app.sql<AuditRow>(`
    select action, actor_kind, actor_id, subject_id, account_id, related_ids from audit_events
    where id <> all($1::uuid[]) order by at, action`, [seen]);
}

async function asKey(hmac: string, text: string, params: unknown[]) {
  const outcome = await app.callAs({ role: 'pfp_app', apiKeyHMAC: hmac, text, params, commit: true });
  expect(outcome.code).toBeNull();
}

describe('audit rows', () => {
  it('records key create and revoke by the local admin role', async () => {
    const context = startScenario(app, 21);
    const account = await seedAccount(context);
    // Seeding writes its own audit rows; only what follows is under test.
    const since = await auditIDs();
    const created = await app.callAs({
      role: 'pfp_admin_dev', commit: true, text: `select admin_create_api_key($1, 'test', 'CI', 'hmac-value', 'a1b2') as id`, params: [account.accountID],
    });
    const keyID = String(created.rows[0]?.['id']);
    app.clock.advance(1000);
    expect((await app.callAs({ role: 'pfp_admin_dev', commit: true, text: 'select admin_revoke_api_key($1)', params: [keyID] })).code).toBeNull();
    expect(await auditSince(since)).toEqual([
      { action: AUDIT_API_KEY_CREATED, actor_kind: 'admin_dev', actor_id: null, subject_id: keyID, account_id: account.accountID, related_ids: {} },
      { action: AUDIT_API_KEY_REVOKED, actor_kind: 'admin_dev', actor_id: null, subject_id: keyID, account_id: account.accountID, related_ids: {} },
    ]);
    const live = await app.callAs({ role: 'pfp_admin_dev', text: `select admin_create_api_key($1, 'live', 'Prod', 'hmac-live', 'zz99')`, params: [account.accountID] });
    expect(live.code).toBe('ERR_LIVE_MODE_UNAVAILABLE');
  });

  it('records the admin login role as the local admin, with or without SET ROLE to pfp_admin_dev', async () => {
    const context = startScenario(app, 24);
    const account = await seedAccount(context);
    const since = await auditIDs();
    const created = await app.callAs({
      role: 'pfp_admin_dev_login', commit: true, text: `select admin_create_api_key($1, 'test', 'CLI', 'hmac-login', 'c3d4') as id`, params: [account.accountID],
    });
    expect(created.code).toBeNull();
    expect((await auditSince(since)).map((row) => [row.action, row.actor_kind])).toEqual([[AUDIT_API_KEY_CREATED, 'admin_dev']]);
  });

  it("records endpoint, link, data and setting changes made under an API key, as that key", async () => {
    const context = startScenario(app, 22);
    const account = await seedAccount(context);
    const request = await seedRequest(context, account, { status: 'canceled' });
    const linked = await seedRequest(context, account, { status: 'awaiting_signer' });
    const key = account.testKey;
    // Seeding writes its own audit rows; only what follows is under test.
    const since = await auditIDs();
    await asKey(key.hmac, `insert into webhook_endpoints (id, account_id, mode, url, secret_wrapped) values ('we_audit', $1, 'test', 'https://hooks.example.com/a', 'wrapped-1')`, [account.accountID]);
    app.clock.advance(1000);
    await asKey(key.hmac, `update webhook_endpoints set url = 'https://hooks.example.com/b' where id = 'we_audit'`, []);
    app.clock.advance(1000);
    await asKey(key.hmac, `update webhook_endpoints set secret_wrapped = 'wrapped-2' where id = 'we_audit'`, []);
    app.clock.advance(1000);
    await asKey(key.hmac, `update webhook_endpoints set deleted_at = now() where id = 'we_audit'`, []);
    app.clock.advance(1000);
    await asKey(key.hmac, `update requests set signer_token_hmac = 'new-signer-hmac', pdf_token_hmac = 'new-pdf-hmac' where id = $1`, [linked.requestID]);
    app.clock.advance(1000);
    await asKey(key.hmac, `update requests set data_deleted_at = now(), signer_name_sealed = null, signer_address_sealed = null, metadata_sealed = null,
      name_hmac = null, address_hmac = null, signer_token_hmac = null, pdf_token_hmac = null, stamped_object_key = null,
      signer_city = null, signer_state = null where id = $1`, [request.requestID]);
    app.clock.advance(1000);
    await app.sql(`update accounts set support_contact = 'https://help.example.com' where id = $1`, [account.accountID]);
    const rows = await auditSince(since);
    const byKey = { actor_kind: 'api_key', actor_id: key.id, account_id: account.accountID, related_ids: {} };
    expect(rows).toEqual([
      { action: AUDIT_WEBHOOK_ENDPOINT_CREATED, subject_id: 'we_audit', ...byKey },
      { action: AUDIT_WEBHOOK_SECRET_ISSUED, subject_id: 'we_audit', ...byKey },
      { action: AUDIT_WEBHOOK_ENDPOINT_UPDATED, subject_id: 'we_audit', ...byKey },
      { action: AUDIT_WEBHOOK_SECRET_ISSUED, subject_id: 'we_audit', ...byKey },
      { action: AUDIT_WEBHOOK_ENDPOINT_DELETED, subject_id: 'we_audit', ...byKey },
      { action: AUDIT_SIGNER_LINK_ROTATED, subject_id: linked.requestID, ...byKey },
      { action: AUDIT_REQUEST_DATA_DELETED, subject_id: request.requestID, ...byKey },
      { action: AUDIT_ACCOUNT_SETTING_CHANGED, subject_id: account.accountID, actor_kind: 'system', actor_id: null, account_id: account.accountID, related_ids: {} },
    ]);
  });

  it('holds IDs and codes only: no audit column carries a URL, a secret or a sealed value', async () => {
    const context = startScenario(app, 23);
    const account = await seedAccount(context);
    await asKey(account.testKey.hmac, `insert into webhook_endpoints (id, account_id, mode, url, secret_wrapped) values ('we_ids', $1, 'test', 'https://hooks.example.com/ids', 'wrapped-secret-value')`, [account.accountID]);
    const leaked = await app.sql(`select * from audit_events where row_to_json(audit_events)::text ~ '(https://|wrapped-secret-value|v1\\.)'`);
    expect(leaked).toEqual([]);
  });
});
