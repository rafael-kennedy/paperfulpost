// Disputes and failed refunds from the Stripe webhook. Breaks when a live
// chargeback does not freeze the account, when dispute money is written
// twice or not as Stripe moved it, when a won dispute or a closed inquiry
// leaves the account frozen, when a later dispute lifts a lost one's
// freeze or a lost dispute never reaches the destroy path's marker, when
// Stripe test cards freeze or alert anything, or when a failed refund is
// not owed back by hand.
import { describe, expect, it } from 'vitest';
import type { Mode } from '@/accounts/accounts-shared';
import { AUDIT_REFUND_FAILED, AUDIT_TOP_UP_DISPUTE } from '@/audit/audit-shared';
import { DAY } from '@/clock/clock-contract';
import { ALERT_STRIPE_REFUND_FAILED, ALERT_STRIPE_REFUND_UNKNOWN } from '@/ops-alerts/ops-alerts-shared';
import { seedAccount } from '@/seed/scenarios/scenario-builders';
import { startScenario } from '@/test-utils/scenario';
import { useTestApp } from '@/test-utils/setup-app';
import { disputeEvent, postStripeEvent, refundUpdatedEvent, seedPaidTopUp, type BalanceTransactionFixture, type StripeEventFixture } from '@/test-utils/stripe-fixtures';

const app = useTestApp();

async function post(mode: Mode, event: StripeEventFixture, options: { readonly secret?: string; readonly signedAt?: Date } = {}): Promise<number> {
  return postStripeEvent(app, { mode, event }, options);
}

type Dispute = { readonly mode: Mode; readonly disputeID: string; readonly paymentIntentID: string };

async function sendDispute(dispute: Dispute, type: string, details: { status?: string; balanceTransactions?: readonly BalanceTransactionFixture[] } = {}): Promise<void> {
  const event = disputeEvent(`charge.dispute.${type}`, { ...dispute, status: details.status ?? 'needs_response', balanceTransactions: details.balanceTransactions ?? [] });
  expect(await post(dispute.mode, event)).toBe(200);
}

async function isFrozen(accountID: string): Promise<boolean> {
  const [row] = await app.sql<{ frozen: boolean }>('select app_account_frozen($1) as frozen', [accountID]);
  return row?.frozen === true;
}

async function listEntries(accountID: string, mode: Mode): Promise<[string, number][]> {
  const rows = await app.sql<{ kind: string; cents: number }>(
    `select kind, cents from ledger_entries where account_id = $1 and mode = $2 and kind <> 'top_up' order by kind`, [accountID, mode]);
  return rows.map((row) => [row.kind, row.cents]);
}

async function readAvailable(accountID: string, mode: Mode): Promise<number> {
  const [row] = await app.sql<{ available_cents: number }>('select available_cents from account_balances where account_id = $1 and mode = $2', [accountID, mode]);
  return row?.available_cents ?? 0;
}

const WITHDRAWAL = { id: 'txn_synthetic_withdrawal', amount: -10_000, fee: 1500 };
const REINSTATEMENT = { id: 'txn_synthetic_reinstatement', amount: 10_000, fee: 0 };

describe('Stripe disputes', () => {
  it('freezes on a live dispute, writes its money once as Stripe moved it, and unfreezes when it is won', async () => {
    const context = startScenario(app, 611);
    const account = await seedAccount(context);
    const paid = await seedPaidTopUp(context, { accountID: account.accountID, mode: 'live', amountCents: 10_000 });
    await app.sql('update accounts set low_balance_cents = 5000 where id = $1', [account.accountID]);
    const dispute = { mode: 'live', disputeID: 'dp_synthetic_won', paymentIntentID: paid.paymentIntentID } as const;

    await sendDispute(dispute, 'funds_withdrawn', { balanceTransactions: [WITHDRAWAL] });
    await sendDispute(dispute, 'funds_withdrawn', { balanceTransactions: [WITHDRAWAL] });
    expect(await listEntries(account.accountID, 'live')).toEqual([['dispute', -10_000], ['dispute_fee', -1500]]);
    expect(await app.sql(`select type from events where type = 'balance.low'`)).toEqual([{ type: 'balance.low' }]);
    await sendDispute(dispute, 'created');
    expect(await isFrozen(account.accountID)).toBe(true);
    await sendDispute(dispute, 'funds_reinstated', { balanceTransactions: [WITHDRAWAL, REINSTATEMENT] });
    await sendDispute(dispute, 'closed', { status: 'won', balanceTransactions: [WITHDRAWAL, REINSTATEMENT] });
    expect(await listEntries(account.accountID, 'live')).toEqual([['dispute', -10_000], ['dispute_fee', -1500], ['dispute_reversal', 10_000]]);
    expect(await readAvailable(account.accountID, 'live')).toBe(8500);
    expect(await isFrozen(account.accountID)).toBe(false);
    expect(await app.sql('select dispute_status from top_ups where id = $1', [paid.topUpID])).toEqual([{ dispute_status: 'won' }]);
    expect(await app.sql(`select related_ids->>'status' as status from audit_events where action = $1 order by related_ids->>'status' desc`, [AUDIT_TOP_UP_DISPUTE]))
      .toEqual([{ status: 'won' }, { status: 'open' }]);
  });

  it('keeps a lost dispute frozen for good, with a marker 30 days out, whatever later disputes do', async () => {
    const context = startScenario(app, 612);
    const account = await seedAccount(context);
    const topUps = [];
    for (let index = 0; index < 3; index += 1) topUps.push(await seedPaidTopUp(context, { accountID: account.accountID, mode: 'live', amountCents: 10_000 }));
    const [first, second, third] = topUps.map((paid, index) => ({ mode: 'live', disputeID: `dp_synthetic_${index}`, paymentIntentID: paid.paymentIntentID } as const));
    if (first === undefined || second === undefined || third === undefined) throw new TypeError('three top-ups');

    await sendDispute(first, 'created');
    await sendDispute(first, 'funds_withdrawn', { balanceTransactions: [WITHDRAWAL] });
    await sendDispute(first, 'closed', { status: 'lost' });
    const destroyAt = new Date(app.clock.now().getTime() + 30 * DAY).toISOString().slice(0, 13);
    expect([...app.deadlines.values.keys()]).toContain(`due:${destroyAt}`);
    await sendDispute(second, 'created');
    await sendDispute(second, 'closed', { status: 'won' });
    await sendDispute(third, 'created', { status: 'warning_needs_response' });
    await sendDispute(third, 'closed', { status: 'warning_closed' });

    expect(await isFrozen(account.accountID)).toBe(true);
    expect(await app.sql(`select dispute_id, lost_at is not null as lost, cleared_at is not null as cleared from account_freezes order by dispute_id`)).toEqual([
      { dispute_id: 'dp_synthetic_0', lost: true, cleared: false },
      { dispute_id: 'dp_synthetic_1', lost: false, cleared: true },
      { dispute_id: 'dp_synthetic_2', lost: false, cleared: true },
    ]);
    expect(await listEntries(account.accountID, 'live')).toEqual([['dispute', -10_000], ['dispute_fee', -1500]]);
  });

  it('keeps the account frozen until the last of two open disputes closes, and an inquiry moves no money', async () => {
    const context = startScenario(app, 613);
    const account = await seedAccount(context);
    const chargeback = { mode: 'live', disputeID: 'dp_synthetic_chargeback', paymentIntentID: (await seedPaidTopUp(context, { accountID: account.accountID, mode: 'live', amountCents: 2500 })).paymentIntentID } as const;
    const inquiry = { mode: 'live', disputeID: 'dp_synthetic_inquiry', paymentIntentID: (await seedPaidTopUp(context, { accountID: account.accountID, mode: 'live', amountCents: 2500 })).paymentIntentID } as const;
    await sendDispute(chargeback, 'created');
    await sendDispute(inquiry, 'created', { status: 'warning_needs_response' });
    await sendDispute(chargeback, 'closed', { status: 'won' });
    expect(await isFrozen(account.accountID)).toBe(true);
    await sendDispute(inquiry, 'closed', { status: 'warning_closed' });
    expect(await isFrozen(account.accountID)).toBe(false);
    expect(await readAvailable(account.accountID, 'live')).toBe(5000);
  });

  it('touches only the test-mode ledger and dispute status for test-mode disputes and failed refunds', async () => {
    const context = startScenario(app, 614);
    const account = await seedAccount(context);
    const paid = await seedPaidTopUp(context, { accountID: account.accountID, mode: 'test', amountCents: 10_000 });
    const dispute = { mode: 'test', disputeID: 'dp_synthetic_test', paymentIntentID: paid.paymentIntentID } as const;
    await sendDispute(dispute, 'created');
    await sendDispute(dispute, 'funds_withdrawn', { balanceTransactions: [WITHDRAWAL] });
    await sendDispute(dispute, 'closed', { status: 'lost' });
    await app.sql(`select ledger_append($1, 'test', 'refund_to_card', -2000, null, $2, 're_synthetic_test', null)`, [account.accountID, paid.topUpID]);
    expect(await post('test', refundUpdatedEvent({ mode: 'test', refundID: 're_synthetic_test', status: 'failed', amountCents: 2000, topUpID: paid.topUpID }))).toBe(200);

    expect(await listEntries(account.accountID, 'test')).toEqual([
      ['dispute', -10_000], ['dispute_fee', -1500], ['refund_owed', -2000], ['refund_to_card', -2000], ['refund_to_card_failed', 2000],
    ]);
    expect(await app.sql('select dispute_status from top_ups where id = $1', [paid.topUpID])).toEqual([{ dispute_status: 'lost' }]);
    expect(await app.sql('select count(*)::int as n from account_freezes')).toEqual([{ n: 0 }]);
    expect([...app.deadlines.values.keys()].every((key) => key.endsWith('T00'))).toBe(true);
    expect(app.operatorAlerts).toEqual([]);
  });
});

describe('Stripe refunds', () => {
  it('owes a failed live refund back by hand once, without reopening close, and alerts on refunds close did not make', async () => {
    const context = startScenario(app, 615);
    const account = await seedAccount(context);
    const paid = await seedPaidTopUp(context, { accountID: account.accountID, mode: 'live', amountCents: 3000 });
    await app.sql(`select ledger_append($1, 'live', 'refund_to_card', -3000, null, $2, 're_synthetic_live', null)`, [account.accountID, paid.topUpID]);
    await app.sql(`update accounts set close_state = 'closed', closing_at = $2, closed_at = $2 where id = $1`, [account.accountID, app.clock.now()]);
    const failed = refundUpdatedEvent({ mode: 'live', refundID: 're_synthetic_live', status: 'failed', amountCents: 3000, topUpID: paid.topUpID });
    expect(await post('live', failed)).toBe(200);
    expect(await post('live', failed)).toBe(200);

    expect(await listEntries(account.accountID, 'live')).toEqual([['refund_owed', -3000], ['refund_to_card', -3000], ['refund_to_card_failed', 3000]]);
    expect(await readAvailable(account.accountID, 'live')).toBe(0);
    expect(await app.sql('select count(*)::int as n from audit_events where action = $1', [AUDIT_REFUND_FAILED])).toEqual([{ n: 1 }]);
    expect(await app.sql(`select count(*)::int as n from task_outbox where task = 'close_account'`)).toEqual([{ n: 0 }]);
    expect(await post('live', refundUpdatedEvent({ mode: 'live', refundID: 're_synthetic_dashboard', status: 'succeeded', amountCents: 500, topUpID: null }))).toBe(200);
    expect(app.operatorAlerts).toEqual([ALERT_STRIPE_REFUND_FAILED, ALERT_STRIPE_REFUND_UNKNOWN]);
  });
});
