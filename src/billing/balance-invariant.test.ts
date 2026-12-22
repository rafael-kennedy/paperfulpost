// The balance invariant over random sequences of creates, settles,
// refunds, top-ups, disputes, reversals and adjustments, in both modes:
// available + refundable + settled equals the money that came in or went
// out (every entry that is not a charge, refund or settle), the cached
// available equals the ledger's effects, and each request's entries match
// its lines. A line once settled can never be refunded. Breaks when money
// appears or vanishes: a charge without its entry, a settle or refund that
// skips the ledger, or a cache that drifts from the entries.
import { describe, expect, it } from 'vitest';
import type { Mode } from '@/accounts/accounts-shared';
import { appendLedgerEntry, chargeAccount, priceRequest, readPriceList, refundOpenCharges, settleCharges, type LedgerEntryInput, type SettleEvent } from '@/billing/billing-contract';
import type { AppTransaction } from '@/database/database-contract';
import { createAppError, toAppError } from '@/errors/app-error';
import type { Rng } from '@/seed/create-rng';
import { seedAccount, seedAPIKey, seedPriceList, seedRequest, type ScenarioContext, type SeededAccount } from '@/seed/scenarios/scenario-builders';
import { seedLiveReadiness } from '@/seed/scenarios/seed-live-readiness';
import { startScenario } from '@/test-utils/scenario';
import { useTestApp } from '@/test-utils/setup-app';

const app = useTestApp();

const SETTLE_EVENTS: readonly SettleEvent[] = ['first_return_received', 'caller_end', 'lob_accepted', 'attestation_done', 'hold_filed'];
const STEPS = 40;

type World = {
  readonly context: ScenarioContext;
  readonly account: SeededAccount;
  readonly keys: Readonly<Record<Mode, string>>;
  readonly requests: { readonly requestID: string; readonly mode: Mode }[];
  provider: number;
};

async function asCaller<T>(world: World, mode: Mode, work: (tx: AppTransaction) => Promise<T>): Promise<T> {
  return app.transact({ role: 'pfp_app', apiKeyHMAC: world.keys[mode] }, work);
}

async function appendAsOwner(entry: LedgerEntryInput): Promise<void> {
  await app.db.transaction(async (tx) => appendLedgerEntry(tx, entry));
}

// A request row whose seeded lines are removed, then charged the way a
// create charges it. A live charge past available rolls back.
async function create(world: World, mode: Mode, rng: Rng): Promise<void> {
  const seeded = await seedRequest(world.context, world.account, { status: 'awaiting_signer', mode });
  await app.sql('delete from request_charges where request_id = $1', [seeded.requestID]);
  const deps = { vault: app.vault, clock: app.clock, outboxMarker: app.webhooks.outboxMarker, deadlines: app.deadlines };
  const charged = await asCaller(world, mode, async (tx) => {
    const price = priceRequest(await readPriceList(tx), {
      mode, pageCount: rng.integer(1, 30), branding: rng.pick(['standard', 'unbranded'] as const), attestation: rng.chance(0.5),
      holdDays: rng.chance(0.5) ? rng.integer(30, 2555) : null, mail: rng.pick(['none', 'letter', 'letter_with_return_envelope'] as const),
    });
    await chargeAccount(tx, deps, { owner: { requestID: seeded.requestID, accountID: world.account.accountID, mode, now: app.clock.now() }, price });
    return true;
  }).catch((error: unknown) => {
    if (toAppError(error).code === 'ERR_INSUFFICIENT_BALANCE') return false;
    throw error;
  });
  if (charged) world.requests.push({ requestID: seeded.requestID, mode });
}

async function moveMoney(world: World, mode: Mode, rng: Rng): Promise<void> {
  world.provider += 1;
  const providerObjectID = `obj_${String(world.provider)}`;
  const base = { accountID: world.account.accountID, mode, providerObjectID };
  const cents = rng.integer(1, 40) * 100;
  switch (rng.pick(['top_up', 'top_up', 'dispute', 'dispute_reversal', 'adjustment'] as const)) {
    case 'top_up':
      return appendAsOwner({ ...base, kind: 'top_up', cents });
    case 'dispute':
      await appendAsOwner({ ...base, kind: 'dispute', cents: -cents });
      return appendAsOwner({ ...base, kind: 'dispute_fee', cents: -1500 });
    case 'dispute_reversal':
      return appendAsOwner({ ...base, kind: 'dispute_reversal', cents });
    case 'adjustment':
      return appendAsOwner({ accountID: base.accountID, mode, kind: 'adjustment', cents: rng.chance(0.5) ? cents : -cents, reason: 'goodwill_credit' });
  }
}

async function step(world: World, rng: Rng): Promise<void> {
  const mode = rng.pick(['test', 'live'] as const);
  const action = rng.pick(['create', 'create', 'settle', 'refund', 'money'] as const);
  const open = world.requests.filter((request) => request.mode === mode);
  const target = open.length === 0 ? undefined : rng.pick(open);
  if (action === 'create' || (action !== 'money' && target === undefined)) return create(world, mode, rng);
  if (action === 'money' || target === undefined) return moveMoney(world, mode, rng);
  const settlesOn = rng.pick(SETTLE_EVENTS);
  await asCaller(world, mode, async (tx) => (action === 'settle' ? settleCharges(tx, target.requestID, settlesOn) : refundOpenCharges(tx, target.requestID)));
}

type Totals = { available: number; effects: number; refundable: number; settled: number; external: number };

async function readTotals(accountID: string, mode: Mode): Promise<Totals> {
  const [totals] = await app.sql<Totals>(`select
    (select coalesce(sum(available_cents), 0) from account_balances where account_id = $1 and mode = $2)::int as available,
    (select coalesce(sum(case when kind = 'settle' then 0 else cents end), 0) from ledger_entries where account_id = $1 and mode = $2)::int as effects,
    (select coalesce(sum(cents) filter (where state = 'refundable'), 0) from request_charges where account_id = $1 and mode = $2)::int as refundable,
    (select coalesce(sum(cents) filter (where state = 'settled'), 0) from request_charges where account_id = $1 and mode = $2)::int as settled,
    (select coalesce(sum(cents), 0) from ledger_entries where account_id = $1 and mode = $2 and kind not in ('charge', 'refund', 'settle'))::int as external`,
  [accountID, mode]);
  if (totals === undefined) throw createAppError('ERR_INTERNAL');
  return totals;
}

// Requests whose entries disagree with their lines: the charge is the sum
// of every line, settles the settled lines, refunds the refunded ones.
async function listDriftedRequests(accountID: string): Promise<unknown[]> {
  return app.sql(`select c.request_id from request_charges c where c.account_id = $1 group by c.request_id
    having sum(c.cents) <> -(select coalesce(sum(cents), 0) from ledger_entries e where e.request_id = c.request_id and e.kind = 'charge')
      or coalesce(sum(c.cents) filter (where c.state = 'settled'), 0) <> (select coalesce(sum(cents), 0) from ledger_entries e where e.request_id = c.request_id and e.kind = 'settle')
      or coalesce(sum(c.cents) filter (where c.state = 'refunded'), 0) <> (select coalesce(sum(cents), 0) from ledger_entries e where e.request_id = c.request_id and e.kind = 'refund')`,
  [accountID]);
}

async function arrange(seed: number): Promise<World> {
  await app.sql('update platform_settings set live_mode_enabled = true where id = 1');
  const context = startScenario(app, seed);
  await seedPriceList(context);
  const account = await seedAccount(context);
  const liveKey = await seedAPIKey(context, account, 'live');
  await seedLiveReadiness(context, account, { topUpCents: 2500 });
  return { context, account, keys: { test: account.testKey.hmac, live: liveKey.hmac }, requests: [], provider: 0 };
}

describe('the balance invariant', () => {
  it('holds after every step of random sequences in both modes', async () => {
    for (const seed of [5201, 5202, 5203]) {
      await app.reset();
      const world = await arrange(seed);
      for (let index = 0; index < STEPS; index += 1) await step(world, world.context.rng);
      for (const mode of ['test', 'live'] as const) {
        const totals = await readTotals(world.account.accountID, mode);
        expect(totals.available, `seed ${String(seed)} ${mode} cache`).toBe(totals.effects);
        expect(totals.available + totals.refundable + totals.settled, `seed ${String(seed)} ${mode}`).toBe(totals.external);
      }
      expect(await listDriftedRequests(world.account.accountID), `seed ${String(seed)}`).toEqual([]);
    }
  });

  it('never refunds a settled line', async () => {
    const world = await arrange(5204);
    await create(world, 'test', world.context.rng);
    const request = world.requests[0];
    if (request === undefined) throw createAppError('ERR_INTERNAL');
    await asCaller(world, 'test', async (tx) => settleCharges(tx, request.requestID, 'first_return_received'));
    const refunded = await app.callAs({
      role: 'pfp_app', apiKeyHMAC: world.keys.test, text: `update request_charges set state = 'refunded', refunded_at = now(), settled_at = null where state = 'settled'`,
    });
    expect(refunded.code).toBe('ERR_INTERNAL');
  });
});
