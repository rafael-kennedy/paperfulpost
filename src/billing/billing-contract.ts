// Prices from price_list (decision 12) and the lines each request was
// charged (plan 0006, Billing). A request stores its own lines, so a price
// change never rewrites one. Test mode charges the same lines with no
// money behind them; the ledger and top-ups are plan C.
import { and, inArray, sql } from 'drizzle-orm';
import { z } from 'zod';
import type { Mode } from '@/accounts/accounts-shared';
import { createAppError } from '@/errors/app-error';
import { queryRows, type AppTransaction } from '@/database/database-contract';
import { requestChargesTable } from '@/billing/billing-schema';

export type ChargeState = 'refundable' | 'settled' | 'refunded';

export type PriceLine = {
  readonly code: string;
  readonly quantity: number;
  readonly unitAmount: number;
  readonly amount: number;
  readonly state: ChargeState;
  readonly settlesOn: string;
};

export type Price = { readonly currency: 'usd'; readonly total: number; readonly lines: readonly PriceLine[] };

const priceRowSchema = z.object({ line: z.string(), cents: z.number().int() });

// The current price of each line: the latest row in effect now.
export async function readPriceList(tx: AppTransaction): Promise<ReadonlyMap<string, number>> {
  const rows = await queryRows(tx, sql`
    select distinct on (line) line, cents from price_list where effective_from <= app_now() order by line, effective_from desc`);
  return new Map(rows.map((row) => {
    const parsed = priceRowSchema.parse(row);
    return [parsed.line, parsed.cents];
  }));
}

// $0.50 a page with a $2.00 minimum, as one "pages" line, plus $1.00 for
// unbranded. Lines missing from the price list (postage, attestation and
// hold until decision 12 and plan C) are not charged.
export function priceRequest(list: ReadonlyMap<string, number>, options: { readonly pageCount: number; readonly branding: 'standard' | 'unbranded' }): Price {
  const perPage = list.get('pages');
  if (perPage === undefined) throw createAppError('ERR_CONFIG_INVALID');
  const minimum = list.get('minimum') ?? 0;
  const lines: PriceLine[] = [{
    code: 'pages', quantity: options.pageCount, unitAmount: perPage, amount: Math.max(perPage * options.pageCount, minimum),
    state: 'refundable', settlesOn: 'first_return_received',
  }];
  const unbranded = list.get('unbranded');
  if (options.branding === 'unbranded' && unbranded !== undefined) {
    lines.push({ code: 'unbranded', quantity: 1, unitAmount: unbranded, amount: unbranded, state: 'refundable', settlesOn: 'first_return_received' });
  }
  return { currency: 'usd', total: lines.reduce((sum, line) => sum + line.amount, 0), lines };
}

export async function insertRequestCharges(tx: AppTransaction, owner: { readonly requestID: string; readonly accountID: string; readonly mode: Mode; readonly now: Date }, price: Price): Promise<void> {
  await tx.insert(requestChargesTable).values(price.lines.map((line) => ({
    requestID: owner.requestID, accountID: owner.accountID, mode: owner.mode, line: line.code, quantity: line.quantity,
    unitCents: line.unitAmount, cents: line.amount, state: line.state, settlesOn: line.settlesOn, createdAt: owner.now,
  })));
}

const stateSchema = z.enum(['refundable', 'settled', 'refunded']);

// Each request's charged lines, for its price object.
export async function readRequestPrices(tx: AppTransaction, requestIDs: readonly string[]): Promise<ReadonlyMap<string, Price>> {
  if (requestIDs.length === 0) return new Map();
  const rows = await tx.select({
    requestID: requestChargesTable.requestID, line: requestChargesTable.line, quantity: requestChargesTable.quantity,
    unitCents: requestChargesTable.unitCents, cents: requestChargesTable.cents, state: requestChargesTable.state, settlesOn: requestChargesTable.settlesOn,
  }).from(requestChargesTable).where(inArray(requestChargesTable.requestID, [...requestIDs])).orderBy(requestChargesTable.createdAt, requestChargesTable.line);
  const lines = new Map<string, PriceLine[]>();
  for (const row of rows) {
    const line: PriceLine = {
      code: row.line, quantity: row.quantity, unitAmount: row.unitCents, amount: row.cents, state: stateSchema.parse(row.state), settlesOn: row.settlesOn,
    };
    lines.set(row.requestID, [...(lines.get(row.requestID) ?? []), line]);
  }
  return new Map(requestIDs.map((id) => {
    const charged = lines.get(id) ?? [];
    return [id, { currency: 'usd', total: charged.filter((line) => line.state !== 'refunded').reduce((sum, line) => sum + line.amount, 0), lines: charged }];
  }));
}

// Refunds every line still refundable: on cancel, work not done comes
// back (plan 0006, Billing); on expiry, after settleChargesOnExpiry, the
// lines whose work can no longer happen. Plan A has no creation fee.
export async function refundOpenCharges(tx: AppTransaction, requestID: string): Promise<void> {
  await tx.update(requestChargesTable).set({ state: 'refunded', refundedAt: sql`app_now()` })
    .where(and(sql`${requestChargesTable.requestID} = ${requestID}`, sql`${requestChargesTable.state} = 'refundable'`));
}

async function settleLines(tx: AppTransaction, requestID: string, settlesOn: string): Promise<void> {
  await tx.update(requestChargesTable).set({ state: 'settled', settledAt: sql`app_now()` })
    .where(and(sql`${requestChargesTable.requestID} = ${requestID}`, sql`${requestChargesTable.state} = 'refundable'`, sql`${requestChargesTable.settlesOn} = ${settlesOn}`));
}

// The pages line settles when the first return arrives (settles_on
// first_return_received, unit 4's transition to processing / received).
export async function settleChargesOnReceipt(tx: AppTransaction, requestID: string): Promise<void> {
  await settleLines(tx, requestID, 'first_return_received');
}

// Expiry, per the parent plan's Billing table (plan 0001, decision 13, and
// its test "an expired one refunds attestation only"). Each line Plan A
// charges, and the ones later plans add, against that table:
// - pages (the Base line): "Expired with no return: not refunded", and
//   "the base [settles] when the first envelope is received or the
//   request expires", so it settles here.
// - unbranded (an add-on to the base, settles_on first_return_received):
//   its work, the unbranded print, is done once mailed, so it settles with
//   the base.
// - Attestation (plan C): refunded when the "request ends without an
//   attestation being done"; an expired request never gets one, so it is
//   refunded, by refundOpenCharges after this.
// - Hold settles at create; outbound mail and return envelope settle when
//   Lob accepts the letter; release is charged only on a confirmed
//   release. None is still refundable here in the normal path.
const SETTLES_ON_EXPIRY: readonly string[] = ['first_return_received'];

export async function settleChargesOnExpiry(tx: AppTransaction, requestID: string): Promise<void> {
  for (const settlesOn of SETTLES_ON_EXPIRY) await settleLines(tx, requestID, settlesOn);
}
