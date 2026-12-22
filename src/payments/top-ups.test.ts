// Top-ups from the dashboard through Stripe Checkout to the signed
// webhook. Breaks when a top-up is credited twice, credited by a forged,
// stale or wrong-mode event or for another amount or currency, when test
// and live top-ups mix up their Stripe keys or balances, when a top-up
// outside the bounds or for a frozen account is opened, or when a
// provider event is kept without its deletion marker.
import { describe, expect, it } from 'vitest';
import type { Mode } from '@/accounts/accounts-shared';
import { AUDIT_TOP_UP_CREATED, AUDIT_TOP_UP_PAID } from '@/audit/audit-shared';
import { HOUR } from '@/clock/clock-contract';
import { callDashboard, seedSignedInAccount, type SignedInAccount } from '@/test-utils/dashboard-client';
import { startScenario } from '@/test-utils/scenario';
import { TEST_ORIGINS, useTestApp } from '@/test-utils/setup-app';
import { answerStripeCheckout, checkoutCompletedEvent, postStripeEvent, type StripeEventFixture } from '@/test-utils/stripe-fixtures';
import { errorCode } from '@/test-utils/test-client';

const app = useTestApp();

async function post(mode: Mode, event: StripeEventFixture, options: { readonly secret?: string; readonly signedAt?: Date } = {}): Promise<number> {
  return postStripeEvent(app, { mode, event }, options);
}

async function openTopUp(signed: SignedInAccount, mode: Mode, amountCents: number): Promise<{ readonly topUpID: string; readonly sessionID: string }> {
  const created = await callDashboard(app, { method: 'POST', path: `/${mode}/top_ups` }, { token: signed.token, json: { amount_cents: amountCents } });
  expect(created.status, JSON.stringify(created.body)).toBe(201);
  const topUpID = String(created.body['id']);
  const [row] = await app.sql<{ checkout_session_id: string }>('select checkout_session_id from top_ups where id = $1', [topUpID]);
  return { topUpID, sessionID: row?.checkout_session_id ?? '' };
}

async function readAvailable(accountID: string, mode: Mode): Promise<number> {
  const [row] = await app.sql<{ available_cents: number }>('select available_cents from account_balances where account_id = $1 and mode = $2', [accountID, mode]);
  return row?.available_cents ?? 0;
}

describe('top-ups', () => {
  it('credits a test and then a live top-up once each, each through its own mode at Stripe', async () => {
    await app.sql('update platform_settings set live_mode_enabled = true where id = 1');
    const signed = await seedSignedInAccount(app, startScenario(app, 601));
    const checkouts = answerStripeCheckout(app);
    for (const mode of ['test', 'live'] as const) {
      const { topUpID, sessionID } = await openTopUp(signed, mode, 10_000);
      const completed = { ...checkoutCompletedEvent({ mode, topUpID, sessionID, amountCents: 10_000 }), id: `evt_once_${mode}` };
      expect(await post(mode, completed)).toBe(200);
      expect(await post(mode, completed)).toBe(200);
      expect(await post(mode, checkoutCompletedEvent({ mode, topUpID, sessionID, amountCents: 10_000 }))).toBe(200);
      expect(await readAvailable(signed.account.accountID, mode)).toBe(10_000);
    }
    expect(checkouts.map((call) => [call.headers.get('authorization'), call.form.get('line_items[0][price_data][unit_amount]'), call.form.get('metadata[mode]')]))
      .toEqual([['Bearer sk_test_fake', '10000', 'test'], ['Bearer sk_live_fake', '10000', 'live']]);
    expect(checkouts[0]?.headers.get('idempotency-key')).toBe(`checkout:${String(checkouts[0]?.form.get('client_reference_id'))}`);
    expect(await app.sql(`select action, actor_kind from audit_events where subject_type = 'top_up' order by action, mode`)).toEqual([
      { action: AUDIT_TOP_UP_CREATED, actor_kind: 'account_user' }, { action: AUDIT_TOP_UP_CREATED, actor_kind: 'account_user' },
      { action: AUDIT_TOP_UP_PAID, actor_kind: 'system' }, { action: AUDIT_TOP_UP_PAID, actor_kind: 'system' },
    ]);
    const listed = await callDashboard(app, { method: 'GET', path: '/live/top_ups' }, { token: signed.token });
    expect(listed.body['data']).toMatchObject([{ object: 'top_up', livemode: true, amount_cents: 10_000, status: 'paid' }]);
    // provider_events rows are deleted 90 days on: the daily marker names
    // the midnight after that day.
    const due = new Date(app.clock.now().getTime() + 91 * 24 * HOUR).toISOString().slice(0, 10);
    expect([...app.deadlines.values.keys()]).toContain(`due:${due}T00`);
  });

  it('credits nothing for a forged, stale or wrong-mode event, or another amount or currency', async () => {
    const signed = await seedSignedInAccount(app, startScenario(app, 602));
    answerStripeCheckout(app);
    const { topUpID, sessionID } = await openTopUp(signed, 'test', 2500);
    const completed = checkoutCompletedEvent({ mode: 'test', topUpID, sessionID, amountCents: 2500 });
    expect(await post('test', completed, { secret: 'whsec_forged_0000000000000000' })).toBe(400);
    expect(app.operatorAlerts).toEqual(['ALERT_STRIPE_SIGNATURE_FAILED']);
    expect(await post('test', completed, { signedAt: new Date(app.clock.now().getTime() - 6 * 60_000) })).toBe(400);
    expect(await post('test', { ...completed, livemode: true })).toBe(400);
    expect(await post('live', completed)).toBe(400);
    expect(await post('test', checkoutCompletedEvent({ mode: 'test', topUpID, sessionID, amountCents: 2500, currency: 'eur' }))).toBe(200);
    expect(await post('test', checkoutCompletedEvent({ mode: 'test', topUpID, sessionID, amountCents: 250_000 }))).toBe(200);
    expect(await post('test', checkoutCompletedEvent({ mode: 'test', topUpID, sessionID: 'cs_fixture_other', amountCents: 2500 }))).toBe(200);
    expect(await readAvailable(signed.account.accountID, 'test')).toBe(0);
    expect(await app.sql('select count(*)::int as n from provider_events')).toEqual([{ n: 3 }]);

    const abandoned = await openTopUp(signed, 'test', 2500);
    const expired = checkoutCompletedEvent({ mode: 'test', ...abandoned, amountCents: 2500 });
    expect(await post('test', { ...expired, type: 'checkout.session.expired' })).toBe(200);
    expect(await app.sql('select status from top_ups where id = $1', [abandoned.topUpID])).toEqual([{ status: 'expired' }]);
  });

  it('opens a top-up only within the bounds and refuses a frozen account', async () => {
    const signed = await seedSignedInAccount(app, startScenario(app, 603));
    const calls = answerStripeCheckout(app);
    const open = async (amount: number) => callDashboard(app, { method: 'POST', path: '/test/top_ups' }, { token: signed.token, json: { amount_cents: amount } });
    expect(errorCode(await open(2499))).toBe('parameter_invalid');
    expect(errorCode(await open(200_001))).toBe('parameter_invalid');
    expect((await open(200_000)).status).toBe(201);
    await app.sql(`select account_freeze($1, 'dispute', 'dp_synthetic_topup')`, [signed.account.accountID]);
    expect(errorCode(await open(2500))).toBe('account_frozen');
    expect(calls).toHaveLength(1);
    expect(await app.sql('select count(*)::int as n from top_ups')).toEqual([{ n: 1 }]);
  });

  it('pays a top-up on the fake Checkout page through the signed test webhook', async () => {
    const signed = await seedSignedInAccount(app, startScenario(app, 604));
    answerStripeCheckout(app);
    const { topUpID } = await openTopUp(signed, 'test', 2500);
    // The fake provider names its sessions cs_test_local_.
    await app.sql(`update top_ups set checkout_session_id = 'cs_test_local_fixture' where id = $1`, [topUpID]);
    const checkout = { session: 'cs_test_local_fixture', top_up: topUpID, amount: '2500' };
    const page = await app.api.request(`${TEST_ORIGINS.app}/dev/fake_checkout?${new URLSearchParams(checkout).toString()}`);
    expect(page.status).toBe(200);
    const paid = await app.api.request(`${TEST_ORIGINS.app}/dev/fake_checkout`, { method: 'POST', body: new URLSearchParams({ ...checkout, result: 'pay' }) });
    expect(paid.status).toBe(303);
    expect(paid.headers.get('location')).toBe(`${TEST_ORIGINS.app}/balance?mode=test&top_up=${topUpID}&checkout=success`);
    expect(await readAvailable(signed.account.accountID, 'test')).toBe(2500);
    // A live session on the fake page is for a local run only.
    const live = await app.api.request(`${TEST_ORIGINS.app}/dev/fake_checkout`, { method: 'POST', body: new URLSearchParams({ ...checkout, session: 'cs_live_local_fixture', result: 'pay' }) });
    expect(live.status).toBe(404);
  });
});
