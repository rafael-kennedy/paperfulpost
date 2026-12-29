// spend_counter_take guards the vendor and email budgets. Breaks when one
// account can take more than its share, when a refusal by the global cap
// still uses up the account's share, when the alert fires more than once a
// period, when test signer email shares live's budget, or when a new month
// does not start over.
import { describe, expect, it } from 'vitest';
import { takeSpendSlot, type SpendKind } from '@/billing/billing-contract';
import type { Mode } from '@/accounts/accounts-shared';
import { useTestApp } from '@/test-utils/setup-app';
import { startScenario } from '@/test-utils/scenario';
import { seedAccount, type SeededAccount } from '@/seed/scenarios/scenario-builders';

const app = useTestApp();

async function take(account: SeededAccount, kind: SpendKind, mode: Mode = 'test') {
  return app.transact({ role: 'pfp_app', apiKeyHMAC: account.testKey.hmac }, async (tx) => takeSpendSlot(tx, { kind, accountID: account.accountID, mode }));
}

async function readUsed(counter: string, accountID: string): Promise<number[]> {
  return (await app.sql<{ used: number }>('select used from spend_counters where counter = $1 and account_id = $2 order by period_start', [counter, accountID]))
    .map((row) => row.used);
}

describe('spend_counter_take', () => {
  it('holds each account to its share and everyone to the global cap, alerting once', async () => {
    await app.sql('update platform_settings set letters_monthly_account = 2, letters_monthly_global = 3, letters_alert_at = 3 where id = 1');
    const context = startScenario(app, 31);
    const a = await seedAccount(context);
    const b = await seedAccount(context);
    expect(await take(a, 'letter')).toEqual({ taken: true, alertDue: false });
    expect(await take(a, 'letter')).toEqual({ taken: true, alertDue: false });
    expect(await take(a, 'letter')).toEqual({ taken: false, refusedBy: 'account' });
    expect(await take(b, 'letter')).toEqual({ taken: true, alertDue: true });
    expect(await take(b, 'letter')).toEqual({ taken: false, refusedBy: 'global' });
    // The global refusal gave b's share back.
    expect(await readUsed('letter', b.accountID)).toEqual([1]);
    expect(await readUsed('letter', '*')).toEqual([3]);

    app.clock.set(new Date('2026-02-01T00:00:01Z'));
    expect(await take(a, 'letter')).toEqual({ taken: true, alertDue: false });
  });

  it('keeps test signer email to its own small monthly share', async () => {
    await app.sql('update platform_settings set signer_emails_monthly_account_test = 1 where id = 1');
    const a = await seedAccount(startScenario(app, 32));
    expect(await take(a, 'signer_email')).toEqual({ taken: true, alertDue: false });
    expect(await take(a, 'signer_email')).toEqual({ taken: false, refusedBy: 'account' });
    expect(await readUsed('signer_email', '*')).toEqual([1]);
  });
});
