// Account close, from the dashboard through the close_account task to
// closed. Breaks when close needs no step-up, when a key or session still
// works once close began, when it waits on a request in flight or leaves
// one waiting on its signer, when a balance is kept, refunded twice (a
// rerun or a re-drive) or refunded from a disputed top-up, when a refused
// refund writes refund_to_card or holds the account in closing, when a
// live refund keeps no Stripe fee or a failed one is not matched back,
// when a test-mode remainder alerts, when money landing after close is
// not refunded, when closed puts no deadline markers, and when a close
// function acts on an open account.
import { describe, expect, it } from 'vitest';
import type { Mode } from '@/accounts/accounts-shared';
import { consumeTask, readTaskRetryDelaySeconds, sweepTasks } from '@/api/consume-task';
import { AUDIT_ACCOUNT_CLOSE_STARTED, AUDIT_ACCOUNT_CLOSED, AUDIT_REFUND_OWED, AUDIT_REFUND_REFUSED, AUDIT_REFUND_TO_CARD } from '@/audit/audit-shared';
import { DAY, MINUTE } from '@/clock/clock-contract';
import { readDeadlineMarkerKey } from '@/deadlines/read-deadline-marker-key';
import { ALERT_CLOSE_DEAD_LETTER, ALERT_CLOSE_REFUND_OWED, ALERT_STRIPE_REFUND_FAILED } from '@/ops-alerts/ops-alerts-shared';
import { generatePendingTopUp } from '@/payments/generate-top-up';
import { topUpsTable } from '@/payments/payments-schema';
import { insertGeneratedRow } from '@/seed/insert-generated-row';
import { seedPriceList, type ScenarioContext } from '@/seed/scenarios/scenario-builders';
import { seedLiveReadiness } from '@/seed/scenarios/seed-live-readiness';
import { callDashboard, seedSignedInAccount, type SignedInAccount } from '@/test-utils/dashboard-client';
import { startScenario } from '@/test-utils/scenario';
import { useTestApp } from '@/test-utils/setup-app';
import { checkoutCompletedEvent, disputeEvent, postStripeEvent, refundUpdatedEvent, seedPaidTopUp } from '@/test-utils/stripe-fixtures';
import { createTestClient } from '@/test-utils/test-client';
import { createRequestThroughAPI } from '@/test-utils/webhook-fixtures';

const app = useTestApp();

const REFUNDS_URL = 'https://api.stripe.com/v1/refunds';

type RefundCall = { readonly key: string | null; readonly secretKey: string | null; readonly paymentIntent: string | null; readonly amount: number };
type RefundAnswer = (call: RefundCall) => Response;

const acceptRefund: RefundAnswer = () => Response.json({ id: `re_synthetic_${crypto.randomUUID().slice(0, 8)}`, status: 'succeeded' });

// Answers Stripe's refunds; one refund per idempotency key, as Stripe
// keeps them, so a repeated key gets the first refund back.
function answerRefunds(answer: RefundAnswer = acceptRefund): RefundCall[] {
  const calls: RefundCall[] = [];
  const byKey = new Map<string, string>();
  app.fetcher.handlers.set(REFUNDS_URL, async (request) => {
    const form = new URLSearchParams(await request.text());
    const call = {
      key: request.headers.get('idempotency-key'), secretKey: request.headers.get('authorization'),
      paymentIntent: form.get('payment_intent'), amount: Number(form.get('amount')),
    };
    calls.push(call);
    const known = call.key === null ? undefined : byKey.get(call.key);
    if (known !== undefined) return new Response(known, { headers: { 'content-type': 'application/json' } });
    const response = answer(call);
    if (response.ok && call.key !== null) byKey.set(call.key, await response.clone().text());
    return response;
  });
  return calls;
}

function answerPaymentFee(paymentIntentID: string, feeCents: number): void {
  const query = new URLSearchParams({ 'expand[]': 'latest_charge.balance_transaction' });
  app.fetcher.handlers.set(`https://api.stripe.com/v1/payment_intents/${paymentIntentID}?${query.toString()}`,
    () => Response.json({ id: paymentIntentID, latest_charge: { id: 'ch_synthetic', balance_transaction: { id: 'txn_synthetic', fee: feeCents, currency: 'usd' } } }));
}

async function beginClose(signedIn: SignedInAccount): Promise<void> {
  const closed = await callDashboard(app, { method: 'POST', path: '/test/account_close' }, { token: signedIn.token });
  expect(closed.status, JSON.stringify(closed.body)).toBe(202);
}

async function runTasks(attempts = 1): Promise<void> {
  for (let attempt = 1; attempt <= attempts; attempt += 1) {
    await app.tasks.drain();
    app.clock.advance(readTaskRetryDelaySeconds(attempt) * 1000);
  }
}

async function readEntries(accountID: string, mode: Mode): Promise<{ kind: string; cents: number; top_up_id: string | null }[]> {
  return app.sql(`select kind, cents, top_up_id from ledger_entries where account_id = $1 and mode = $2
    and kind in ('refund_to_card', 'refund_fee', 'refund_owed', 'refund_to_card_failed') order by created_at, kind, cents`, [accountID, mode]);
}

async function readAccount(accountID: string): Promise<{ close_state: string | null; closed: boolean }> {
  const [row] = await app.sql<{ close_state: string | null; closed: boolean }>(
    'select close_state, closed_at is not null as closed from accounts where id = $1', [accountID]);
  return row ?? { close_state: null, closed: false };
}

async function readAvailable(accountID: string, mode: Mode): Promise<number> {
  const [row] = await app.sql<{ available_cents: number }>('select available_cents from account_balances where account_id = $1 and mode = $2', [accountID, mode]);
  return row?.available_cents ?? 0;
}

async function seedTopUpPaidAt(context: ScenarioContext, topUp: { accountID: string; mode: Mode; amountCents: number; paidAt: Date }) {
  const paid = await seedPaidTopUp(context, topUp);
  await app.sql('update top_ups set paid_at = $2 where id = $1', [paid.topUpID, topUp.paidAt]);
  return paid;
}

describe('account close', () => {
  it('needs a step-up, revokes first, does not wait for paper in flight, refunds newest first once, and puts the deadline markers', async () => {
    const context = startScenario(app, 12_001);
    await seedPriceList(context);
    const signedIn = await seedSignedInAccount(app, context);
    const { accountID } = signedIn.account;
    const client = createTestClient(app, signedIn.account.testKey.raw);
    const older = await seedTopUpPaidAt(context, { accountID, mode: 'test', amountCents: 2500, paidAt: new Date(context.now.getTime() - DAY) });
    const newer = await seedTopUpPaidAt(context, { accountID, mode: 'test', amountCents: 10_000, paidAt: context.now });
    const waiting = await createRequestThroughAPI(client);
    const inFlight = await createRequestThroughAPI(client);
    await app.sql(`update requests set status = 'processing', status_detail = 'checking' where id = $1`, [inFlight]);
    const disputed = await seedTopUpPaidAt(context, { accountID, mode: 'test', amountCents: 5000, paidAt: new Date(context.now.getTime() + MINUTE) });
    await app.sql(`update top_ups set dispute_status = 'lost' where id = $1`, [disputed.topUpID]);
    await app.sql(`select ledger_append($1, 'test', 'dispute', -5000, null, $2, 'txn_synthetic_lost', null)`, [accountID, disputed.topUpID]);
    const calls = answerRefunds();

    const refused = await callDashboard(app, { method: 'POST', path: '/test/account_close' }, { token: signedIn.token });
    expect([refused.status, (refused.body['error'] as { code: string }).code]).toEqual([403, 'step_up_required']);
    await app.sql('update account_sessions set step_up_at = $2 where account_id = $1', [accountID, app.clock.now()]);
    await beginClose(signedIn);
    expect((await client.get('/v1/balance')).status).toBe(401);
    expect((await callDashboard(app, { method: 'GET', path: '/test/v1/balance' }, { token: signedIn.token })).status).toBe(401);

    await runTasks();
    expect(await app.sql('select id, status, status_detail from requests where account_id = $1 order by status', [accountID])).toEqual([
      { id: waiting, status: 'canceled', status_detail: 'account_closed' }, { id: inFlight, status: 'processing', status_detail: 'checking' },
    ]);
    // Two creates charged 200 each and the cancel refunded the pages line
    // (195): 12,295 goes back, newest refundable top-up first; the
    // disputed top-up is skipped.
    expect(calls.map((call) => [call.paymentIntent, call.amount, call.key])).toEqual([
      [newer.paymentIntentID, 10_000, `close:${newer.topUpID}:0`], [older.paymentIntentID, 2295, `close:${older.topUpID}:0`],
    ]);
    expect(await readEntries(accountID, 'test')).toEqual([
      { kind: 'refund_to_card', cents: -10_000, top_up_id: newer.topUpID }, { kind: 'refund_to_card', cents: -2295, top_up_id: older.topUpID },
    ]);
    expect(await readAccount(accountID)).toEqual({ close_state: 'closed', closed: true });
    const [closedRow] = await app.sql<{ closed_at: Date }>('select closed_at from accounts where id = $1', [accountID]);
    const closedAt = closedRow?.closed_at ?? new Date(0);
    const sevenYears = new Date(closedAt);
    sevenYears.setUTCFullYear(sevenYears.getUTCFullYear() + 7);
    expect([...app.deadlines.values.keys()]).toEqual(expect.arrayContaining([
      readDeadlineMarkerKey({ dueAt: closedAt, granularity: 'hour' }, closedAt),
      readDeadlineMarkerKey({ dueAt: new Date(closedAt.getTime() + 30 * DAY), granularity: 'hour' }, closedAt),
      readDeadlineMarkerKey({ dueAt: sevenYears, granularity: 'day' }, closedAt),
    ]));
    expect(app.operatorAlerts).toEqual([]);
    const audited = await app.sql<{ action: string; actor_kind: string }>(`select action, actor_kind from audit_events where account_id = $1 and action in ($2, $3, $4)`,
      [accountID, AUDIT_ACCOUNT_CLOSE_STARTED, AUDIT_REFUND_TO_CARD, AUDIT_ACCOUNT_CLOSED]);
    expect(audited.map((row) => `${row.action}:${row.actor_kind}`).sort()).toEqual([
      `${AUDIT_ACCOUNT_CLOSED}:system`, `${AUDIT_ACCOUNT_CLOSE_STARTED}:account_user`, `${AUDIT_REFUND_TO_CARD}:system`, `${AUDIT_REFUND_TO_CARD}:system`,
    ].sort());

    // Delivered again, the task refunds nothing twice.
    const [task] = await app.sql<{ id: string }>(`select id from task_outbox where account_id = $1 and task = 'close_account'`, [accountID]);
    await consumeTask(app.tasks.deps, { task: 'close_account', taskID: task?.id, accountID }, 1);
    expect(calls).toHaveLength(2);
    expect(await app.sql('select count(*)::int as n from audit_events where action = $1 and subject_id = $2', [AUDIT_ACCOUNT_CLOSED, accountID])).toEqual([{ n: 1 }]);

    // A Checkout tab paid after close is refunded by a new task, which the
    // sweep sends.
    const late = generatePendingTopUp({ accountID, mode: 'test', amountCents: 2500, checkoutSessionID: 'cs_synthetic_late', createdAt: context.now }, context.rng);
    await insertGeneratedRow(app.sql, topUpsTable, late);
    expect(await postStripeEvent(app, { mode: 'test', event: checkoutCompletedEvent({ mode: 'test', topUpID: late.id, sessionID: 'cs_synthetic_late', amountCents: 2500 }) })).toBe(200);
    app.clock.advance(2 * MINUTE);
    await sweepTasks(app.tasks.deps);
    await runTasks();
    expect(calls.map((call) => [call.paymentIntent, call.amount]).at(-1)).toEqual([`pi_fixture_${late.id}`, 2500]);
    expect(await readAvailable(accountID, 'test')).toBe(0);
  });

  it('keeps Stripe\'s fee on a live refund, and a refund that fails later comes back as refund_owed', async () => {
    await app.sql('update platform_settings set live_mode_enabled = true where id = 1');
    const context = startScenario(app, 12_002);
    const signedIn = await seedSignedInAccount(app, context, { steppedUp: true });
    const { accountID } = signedIn.account;
    await seedLiveReadiness(context, signedIn.account, { topUpCents: 10_000 });
    const [topUp] = await app.sql<{ id: string; payment_intent_id: string }>(`select id, payment_intent_id from top_ups where account_id = $1 and mode = 'live'`, [accountID]);
    if (topUp === undefined) throw new TypeError('no live top-up');
    answerPaymentFee(topUp.payment_intent_id, 320);
    const calls = answerRefunds(() => Response.json({ id: 're_synthetic_live', status: 'pending' }));

    await beginClose(signedIn);
    await runTasks();
    expect(calls.map((call) => [call.secretKey, call.amount])).toEqual([['Bearer sk_live_fake', 9680]]);
    expect(await readEntries(accountID, 'live')).toEqual([
      { kind: 'refund_fee', cents: -320, top_up_id: topUp.id }, { kind: 'refund_to_card', cents: -9680, top_up_id: topUp.id },
    ]);
    expect(await readAccount(accountID)).toEqual({ close_state: 'closed', closed: true });

    const failed = refundUpdatedEvent({ mode: 'live', refundID: 're_synthetic_live', status: 'failed', amountCents: 9680, topUpID: topUp.id });
    expect(await postStripeEvent(app, { mode: 'live', event: failed })).toBe(200);
    expect((await readEntries(accountID, 'live')).map((entry) => [entry.kind, entry.cents])).toEqual([
      ['refund_fee', -320], ['refund_to_card', -9680], ['refund_owed', -9680], ['refund_to_card_failed', 9680],
    ]);
    expect(app.operatorAlerts).toEqual([ALERT_STRIPE_REFUND_FAILED]);
    expect(await readAvailable(accountID, 'live')).toBe(0);
  });

  it('owes a refused refund by hand, alerting in live mode only, and still reaches closed', async () => {
    await app.sql('update platform_settings set live_mode_enabled = true, refund_fee_deducted = false where id = 1');
    const context = startScenario(app, 12_003);
    const signedIn = await seedSignedInAccount(app, context, { steppedUp: true });
    const { accountID } = signedIn.account;
    await seedLiveReadiness(context, signedIn.account, { topUpCents: 4000 });
    await seedPaidTopUp(context, { accountID, mode: 'test', amountCents: 2500 });
    const calls = answerRefunds(() => Response.json({ error: { code: 'charge_expired_for_refund' } }, { status: 400 }));

    await beginClose(signedIn);
    await runTasks();
    expect(calls.map((call) => call.amount).sort()).toEqual([2500, 4000]);
    expect(await readEntries(accountID, 'live')).toEqual([{ kind: 'refund_owed', cents: -4000, top_up_id: expect.any(String) }]);
    expect(await readEntries(accountID, 'test')).toEqual([{ kind: 'refund_owed', cents: -2500, top_up_id: expect.any(String) }]);
    expect(app.operatorAlerts).toEqual([ALERT_CLOSE_REFUND_OWED]);
    expect(await app.sql('select mode from audit_events where action = $1 order by mode', [AUDIT_REFUND_OWED])).toEqual([{ mode: 'live' }, { mode: 'test' }]);
    expect(await app.sql(`select related_ids->>'http_status' as status from audit_events where action = $1`, [AUDIT_REFUND_REFUSED])).toEqual([{ status: '400' }, { status: '400' }]);
    expect(await readAccount(accountID)).toEqual({ close_state: 'closed', closed: true });
  });

  it('alerts when the task dead-letters with Stripe down, and a re-drive sends the same refund and closes', async () => {
    const context = startScenario(app, 12_004);
    const signedIn = await seedSignedInAccount(app, context, { steppedUp: true });
    const { accountID } = signedIn.account;
    await seedPaidTopUp(context, { accountID, mode: 'test', amountCents: 2500 });
    let stripeUp = false;
    const calls = answerRefunds((call) => (stripeUp ? acceptRefund(call) : Response.json({}, { status: 503 })));

    await beginClose(signedIn);
    await runTasks(11);
    expect(app.tasks.dead).toHaveLength(1);
    expect(app.operatorAlerts).toEqual([ALERT_CLOSE_DEAD_LETTER]);
    expect(await readAccount(accountID)).toEqual({ close_state: 'closing', closed: false });

    stripeUp = true;
    await app.tasks.queue.sendBatch(app.tasks.dead.map((body) => ({ body })));
    await runTasks();
    expect(new Set(calls.map((call) => call.key)).size).toBe(1);
    expect((await readEntries(accountID, 'test')).map((entry) => entry.cents)).toEqual([-2500]);
    expect(await readAccount(accountID)).toEqual({ close_state: 'closed', closed: true });
  });

  it('closes a frozen account without waiting on its paper, and refunds a disputed top-up once the dispute is won', async () => {
    const context = startScenario(app, 12_006);
    await seedPriceList(context);
    const signedIn = await seedSignedInAccount(app, context, { steppedUp: true });
    const { accountID } = signedIn.account;
    const client = createTestClient(app, signedIn.account.testKey.raw);
    const inFlight = await createRequestThroughAPI(client);
    await app.sql(`update requests set status = 'processing', status_detail = 'checking' where id = $1`, [inFlight]);
    await app.sql(`select account_freeze($1, 'staff_suspension', null)`, [accountID]);
    const plain = await seedPaidTopUp(context, { accountID, mode: 'test', amountCents: 2500 });
    const disputed = await seedTopUpPaidAt(context, { accountID, mode: 'test', amountCents: 5000, paidAt: new Date(context.now.getTime() + MINUTE) });
    const dispute = { mode: 'test', disputeID: 'dp_synthetic_close', paymentIntentID: disputed.paymentIntentID } as const;
    const withdrawal = { id: 'txn_synthetic_close_out', amount: -5000, fee: 0 };
    expect(await postStripeEvent(app, { mode: 'test', event: disputeEvent('charge.dispute.created', { ...dispute, status: 'needs_response' }) })).toBe(200);
    expect(await postStripeEvent(app, { mode: 'test', event: disputeEvent('charge.dispute.funds_withdrawn', { ...dispute, status: 'needs_response', balanceTransactions: [withdrawal] }) })).toBe(200);
    const calls = answerRefunds();

    await beginClose(signedIn);
    await runTasks();
    // 7500 in, 200 charged, the disputed 5000 withdrawn: 2300 back to the
    // undisputed top-up; the request at checking is left as it is.
    expect(calls.map((call) => [call.paymentIntent, call.amount])).toEqual([[plain.paymentIntentID, 2300]]);
    expect(await readAccount(accountID)).toEqual({ close_state: 'closed', closed: true });
    expect(await app.sql('select status_detail from requests where id = $1', [inFlight])).toEqual([{ status_detail: 'checking' }]);

    const reinstated = { id: 'txn_synthetic_close_back', amount: 5000, fee: 0 };
    expect(await postStripeEvent(app, { mode: 'test', event: disputeEvent('charge.dispute.funds_reinstated', { ...dispute, status: 'won', balanceTransactions: [withdrawal, reinstated] }) })).toBe(200);
    expect(await postStripeEvent(app, { mode: 'test', event: disputeEvent('charge.dispute.closed', { ...dispute, status: 'won' }) })).toBe(200);
    app.clock.advance(2 * MINUTE);
    await sweepTasks(app.tasks.deps);
    await runTasks();
    expect(calls.map((call) => [call.paymentIntent, call.amount]).at(-1)).toEqual([disputed.paymentIntentID, 5000]);
    expect(await readAvailable(accountID, 'test')).toBe(0);
  });

  it('refuses every close function for an open account', async () => {
    const context = startScenario(app, 12_005);
    const signedIn = await seedSignedInAccount(app, context);
    const { accountID } = signedIn.account;
    for (const call of [
      `select close_account_state('${accountID}')`, `select close_cancelable_next('${accountID}')`, `select * from close_refund_next('${accountID}', 'test')`,
      `select close_refund_choose('${accountID}', 'test', 'tu_none', 0)`, `select * from close_refund_accepted('${accountID}', 'tu_none', 're_none')`,
      `select close_refund_refused('${accountID}', 'tu_none', 400)`, `select close_account_finish('${accountID}')`,
    ]) {
      await expect(app.transact({ role: 'pfp_provider', apiKeyHMAC: null }, async (tx) => tx.execute(call))).rejects.toThrow('ERR_INTERNAL');
    }
    const key = createTestClient(app, signedIn.account.testKey.raw);
    expect((await key.get('/v1/balance')).status).toBe(200);
    expect(await readAccount(accountID)).toEqual({ close_state: null, closed: false });
  });
});
