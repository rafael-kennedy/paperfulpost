// Account holds: one account_freezes row per dispute and one per staff
// suspension, enforced in the database for keys and sessions alike.
// Breaks when a frozen account can start a request, a charge or a key in
// either mode; when a frozen account can no longer read, cancel or erase;
// when clearing one hold lifts another; when a lost dispute's hold can be
// cleared; or when any request role can set or clear a hold.
import { describe, expect, it } from 'vitest';
import { AUDIT_ACCOUNT_FREEZE_LOST, AUDIT_ACCOUNT_FROZEN, AUDIT_ACCOUNT_UNFROZEN } from '@/audit/audit-shared';
import { seedPriceList, seedRequest } from '@/seed/scenarios/scenario-builders';
import { callDashboard, seedSignedInAccount } from '@/test-utils/dashboard-client';
import { makePlainPDF, pdfBlob } from '@/test-utils/make-documents';
import { startScenario } from '@/test-utils/scenario';
import { useTestApp } from '@/test-utils/setup-app';
import { createTestClient, errorCode } from '@/test-utils/test-client';

const app = useTestApp();

async function freeze(accountID: string, reason: string, disputeID: string | null): Promise<boolean> {
  const [row] = await app.sql<{ opened: boolean }>('select account_freeze($1, $2, $3) as opened', [accountID, reason, disputeID]);
  return row?.opened === true;
}

// As the Stripe webhook's and the staff console's definer functions call them: the
// raised ERR_ code, or null.
async function callAsOwner(text: string, params: unknown[]): Promise<string | null> {
  try {
    await app.sql(text, params);
    return null;
  } catch (error) {
    return /ERR_[A-Z_]+/u.exec(error instanceof Error ? error.message : String(error))?.[0] ?? 'UNEXPECTED';
  }
}

async function unfreeze(accountID: string, reason: string, disputeID: string | null): Promise<string | null> {
  return callAsOwner('select account_unfreeze($1, $2, $3)', [accountID, reason, disputeID]);
}

async function isFrozen(accountID: string): Promise<boolean> {
  const [row] = await app.sql<{ frozen: boolean }>('select app_account_frozen($1) as frozen', [accountID]);
  return row?.frozen === true;
}

describe('account freezes', () => {
  it('refuses new requests, charges and keys through a key and a session, and keeps reads, cancel and delete_data open', async () => {
    const context = startScenario(app, 501);
    await seedPriceList(context);
    const signed = await seedSignedInAccount(app, context);
    const accountID = signed.account.accountID;
    const client = createTestClient(app, signed.account.testKey.raw);
    const open = await seedRequest(context, signed.account, { status: 'awaiting_signer' });
    const done = await seedRequest(context, signed.account, { status: 'completed', overrides: { outcome: 'signed' } });
    expect(await freeze(accountID, 'dispute', 'dp_synthetic_first')).toBe(true);
    expect(await freeze(accountID, 'dispute', 'dp_synthetic_first')).toBe(false);

    const form = new FormData();
    form.set('file', pdfBlob(makePlainPDF(2)));
    form.set('signer[name]', 'Test Signer');
    expect(errorCode(await client.post('/v1/signature_requests', { form }))).toBe('account_frozen');
    const charge = `select * from ledger_append($1, 'test', 'charge', -100, $2, null, null, null)`;
    expect((await app.callAs({ role: 'pfp_app', apiKeyHMAC: signed.account.testKey.hmac, text: charge, params: [accountID, open.requestID] })).code)
      .toBe('ERR_ACCOUNT_FROZEN');
    const sessionHMAC = (await app.sql<{ hmac: string }>('select token_hmac as hmac from account_sessions where account_id = $1', [accountID]))[0]?.hmac ?? '';
    expect((await app.callAs({ role: 'pfp_app', session: { tokenHMAC: sessionHMAC, mode: 'test' }, text: charge, params: [accountID, open.requestID] })).code)
      .toBe('ERR_ACCOUNT_FROZEN');
    expect(errorCode(await callDashboard(app, { method: 'POST', path: '/test/api_keys' }, { token: signed.token, json: { name: 'More' } }))).toBe('account_frozen');
    expect((await callDashboard(app, { method: 'GET', path: '/test/go_live' }, { token: signed.token })).body).toMatchObject({ frozen: true });

    expect((await client.get('/v1/signature_requests')).status).toBe(200);
    expect((await client.post(`/v1/signature_requests/${open.requestID}/cancel`)).status).toBe(200);
    expect((await client.post(`/v1/signature_requests/${done.requestID}/delete_data`)).status).toBe(200);
    expect((await client.post('/v1/webhook_endpoints', { json: { url: 'https://hooks.caller-fixture.net/frozen' } })).status).toBe(201);

    // A staff suspension is its own hold: clearing the dispute leaves it.
    expect(await freeze(accountID, 'staff_suspension', null)).toBe(true);
    expect(await unfreeze(accountID, 'dispute', 'dp_synthetic_first')).toBeNull();
    expect(errorCode(await callDashboard(app, { method: 'POST', path: '/test/api_keys' }, { token: signed.token, json: { name: 'More' } }))).toBe('account_frozen');
    expect(await unfreeze(accountID, 'staff_suspension', null)).toBeNull();
    expect((await callDashboard(app, { method: 'POST', path: '/test/api_keys' }, { token: signed.token, json: { name: 'More' } })).status).toBe(201);
    expect(await app.sql(`select action, related_ids->>'reason' as reason from audit_events where account_id = $1 and action = any($2::text[]) order by at, action`,
      [accountID, [AUDIT_ACCOUNT_FROZEN, AUDIT_ACCOUNT_UNFROZEN]]))
      .toEqual([
        { action: AUDIT_ACCOUNT_FROZEN, reason: 'dispute' }, { action: AUDIT_ACCOUNT_FROZEN, reason: 'staff_suspension' },
        { action: AUDIT_ACCOUNT_UNFROZEN, reason: 'dispute' }, { action: AUDIT_ACCOUNT_UNFROZEN, reason: 'staff_suspension' },
      ]);
  });

  it('never clears a lost dispute, and holds while any other dispute is open', async () => {
    const context = startScenario(app, 502);
    const lostAccount = (await seedSignedInAccount(app, context)).account.accountID;
    await freeze(lostAccount, 'dispute', 'dp_synthetic_lost');
    await app.sql(`select account_freeze_mark_lost($1, 'dp_synthetic_lost')`, [lostAccount]);
    await freeze(lostAccount, 'dispute', 'dp_synthetic_won');
    expect(await unfreeze(lostAccount, 'dispute', 'dp_synthetic_won')).toBeNull();
    expect(await isFrozen(lostAccount)).toBe(true);
    expect(await unfreeze(lostAccount, 'dispute', 'dp_synthetic_lost')).toBe('ERR_ACCOUNT_FROZEN');
    expect(await app.sql('select dispute_id, lost_at is not null as lost, cleared_at is not null as cleared from account_freezes where account_id = $1 order by dispute_id', [lostAccount]))
      .toEqual([{ dispute_id: 'dp_synthetic_lost', lost: true, cleared: false }, { dispute_id: 'dp_synthetic_won', lost: false, cleared: true }]);
    expect(await app.sql('select related_ids from audit_events where action = $1', [AUDIT_ACCOUNT_FREEZE_LOST])).toEqual([{ related_ids: { dispute_id: 'dp_synthetic_lost' } }]);

    const twoOpen = (await seedSignedInAccount(app, context)).account.accountID;
    await freeze(twoOpen, 'dispute', 'dp_synthetic_one');
    await freeze(twoOpen, 'dispute', 'dp_synthetic_two');
    await unfreeze(twoOpen, 'dispute', 'dp_synthetic_one');
    expect(await isFrozen(twoOpen)).toBe(true);
    await unfreeze(twoOpen, 'dispute', 'dp_synthetic_two');
    expect(await isFrozen(twoOpen)).toBe(false);
    // One dispute belongs to one account.
    expect(await callAsOwner(`select account_freeze($1, 'dispute', 'dp_synthetic_one')`, [lostAccount])).toBe('ERR_INTERNAL');

    const holdFunctions = ['account_freeze(text, text, text)', 'account_unfreeze(text, text, text)', 'account_freeze_mark_lost(text, text)'];
    const grants = await app.sql<{ role: string; fn: string }>(`select r.rolname as role, f as fn from pg_roles r cross join unnest($1::text[]) f
      where r.rolname like 'pfp\\_%' and has_function_privilege(r.oid, f, 'execute')`, [holdFunctions]);
    expect(grants).toEqual([]);
  });
});
