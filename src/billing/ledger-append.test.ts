// ledger_append is the one way money moves. Breaks when a live charge can
// take available below zero, when test mode starts refusing, when a
// retried provider entry counts twice, when a settle moves available, when
// pfp_app can append a kind other than charge, refund or settle, or when
// late money to a closed account no longer asks for a refund to card.
import { describe, expect, it } from 'vitest';
import { appendLedgerEntry, type LedgerEntryInput } from '@/billing/billing-contract';
import { toAppError } from '@/errors/app-error';
import { useTestApp } from '@/test-utils/setup-app';
import { startScenario } from '@/test-utils/scenario';
import { seedAccount, seedAPIKey, seedRequest } from '@/seed/scenarios/scenario-builders';
import { seedLiveReadiness } from '@/seed/scenarios/seed-live-readiness';

const app = useTestApp();

async function arrangeLiveAccount() {
  await app.sql('update platform_settings set live_mode_enabled = true where id = 1');
  const context = startScenario(app, 808);
  const account = await seedAccount(context);
  const liveKey = await seedAPIKey(context, account, 'live');
  const live = await seedRequest(context, account, { status: 'awaiting_signer', mode: 'live' });
  const test = await seedRequest(context, account, { status: 'awaiting_signer' });
  return { account, liveKey, live, test };
}

// As the database owner, the way the provider and admin definer functions
// call ledger_append: with no caller identity.
async function appendAsOwner(entry: LedgerEntryInput) {
  return app.db.transaction(async (tx) => appendLedgerEntry(tx, entry)).catch((error: unknown) => {
    throw toAppError(error);
  });
}

async function readAvailable(accountID: string, mode: string): Promise<number | undefined> {
  const [row] = await app.sql<{ cents: number }>('select available_cents as cents from account_balances where account_id = $1 and mode = $2', [accountID, mode]);
  return row?.cents;
}

describe('ledger_append', () => {
  it('refuses a live charge past available and lets test mode go negative', async () => {
    const { account, liveKey, live, test } = await arrangeLiveAccount();
    const accountID = account.accountID;
    await seedLiveReadiness(startScenario(app, 809), account, { topUpCents: 300 });

    const charge = async (cents: number) => app.transact({ role: 'pfp_app', apiKeyHMAC: liveKey.hmac }, async (tx) =>
      appendLedgerEntry(tx, { accountID, mode: 'live', kind: 'charge', cents: -cents, requestID: live.requestID }));
    await expect(charge(301)).rejects.toMatchObject({ code: 'ERR_INSUFFICIENT_BALANCE' });
    expect(await readAvailable(accountID, 'live')).toBe(300);
    expect(await charge(300)).toMatchObject({ availableBefore: 300, availableAfter: 0, closeTask: null });

    const settled = await app.transact({ role: 'pfp_app', apiKeyHMAC: liveKey.hmac }, async (tx) =>
      appendLedgerEntry(tx, { accountID, mode: 'live', kind: 'settle', cents: 300, requestID: live.requestID }));
    expect(settled).toMatchObject({ availableBefore: 0, availableAfter: 0 });

    const testCharge = await app.transact({ role: 'pfp_app', apiKeyHMAC: account.testKey.hmac }, async (tx) =>
      appendLedgerEntry(tx, { accountID, mode: 'test', kind: 'charge', cents: -200, requestID: test.requestID }));
    expect(testCharge).toMatchObject({ availableBefore: 0, availableAfter: -200 });
  });

  it('writes a retried provider entry once and refuses a retry that disagrees', async () => {
    const { account } = await arrangeLiveAccount();
    const topUp = { accountID: account.accountID, mode: 'test', kind: 'top_up', cents: 2500, providerObjectID: 'cs_test_retry' } as const;
    const first = await appendAsOwner(topUp);
    const again = await appendAsOwner(topUp);
    expect(again).toEqual({ entryID: first.entryID, availableBefore: 2500, availableAfter: 2500, closeTask: null });
    await expect(appendAsOwner({ ...topUp, cents: 9900 })).rejects.toMatchObject({ code: 'ERR_INTERNAL' });
    expect(await app.sql('select count(*)::int as n from ledger_entries')).toEqual([{ n: 1 }]);
  });

  it('lets pfp_app append only charge, refund and settle', async () => {
    const { account } = await arrangeLiveAccount();
    const credit = await app.callAs({
      role: 'pfp_app', apiKeyHMAC: account.testKey.hmac,
      text: `select * from ledger_append($1, 'test', 'adjustment', 100000, null, null, null, 'free_money')`, params: [account.accountID],
    });
    expect(credit.code).toBe('ERR_INTERNAL');
    const direct = await app.callAs({
      role: 'pfp_app', apiKeyHMAC: account.testKey.hmac,
      text: `insert into ledger_entries (id, account_id, mode, kind, cents, reason) values ('le_direct', $1, 'test', 'adjustment', 100000, 'free_money')`,
      params: [account.accountID],
    });
    expect(direct.code).toMatch(/permission denied/u);
  });

  it('asks for a close_account task when money reaches a closed account, and only then', async () => {
    const { account } = await arrangeLiveAccount();
    const credit = async (providerObjectID: string) =>
      appendAsOwner({ accountID: account.accountID, mode: 'live', kind: 'dispute_reversal', cents: 2500, providerObjectID });
    expect((await credit('txn_open')).closeTask).toBeNull();
    await app.sql(`update accounts set close_state = 'closed', closing_at = now(), closed_at = now() where id = $1`, [account.accountID]);
    const late = await credit('txn_late');
    expect(late.closeTask).toEqual({ task: 'close_account', taskID: expect.any(String), accountID: account.accountID });
    expect(await app.sql('select task, subject_id, mode from task_outbox where id = $1', [late.closeTask?.taskID])).toEqual([
      { task: 'close_account', subject_id: account.accountID, mode: 'live' },
    ]);
  });
});
