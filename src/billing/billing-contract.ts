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
// unbranded. When the list has a creation_fee row (5 cents, plan 0004),
// that much is carved out of the pages line into its own line, so the
// total is unchanged; it is capped at the pages amount. The fee settles
// on an end the caller caused or accepted (settles_on caller_end) and is
// refunded when we end the request. Lines come back sorted by code, the
// order readRequestPrices reads them, so a quote and its create agree.
// Lines missing from the price list (postage, attestation and hold until
// decision 12 and plan C) are not charged.
export function priceRequest(list: ReadonlyMap<string, number>, options: { readonly pageCount: number; readonly branding: 'standard' | 'unbranded' }): Price {
  const perPage = list.get('pages');
  if (perPage === undefined) throw createAppError('ERR_CONFIG_INVALID');
  const minimum = list.get('minimum') ?? 0;
  const pagesAmount = Math.max(perPage * options.pageCount, minimum);
  const fee = Math.min(list.get('creation_fee') ?? 0, pagesAmount);
  const lines: PriceLine[] = [{
    code: 'pages', quantity: options.pageCount, unitAmount: perPage, amount: pagesAmount - fee,
    state: 'refundable', settlesOn: 'first_return_received',
  }];
  if (fee > 0) lines.push({ code: 'creation_fee', quantity: 1, unitAmount: fee, amount: fee, state: 'refundable', settlesOn: 'caller_end' });
  const unbranded = list.get('unbranded');
  if (options.branding === 'unbranded' && unbranded !== undefined) {
    lines.push({ code: 'unbranded', quantity: 1, unitAmount: unbranded, amount: unbranded, state: 'refundable', settlesOn: 'first_return_received' });
  }
  lines.sort((a, b) => (a.code < b.code ? -1 : 1));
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

// Refunds every line still refundable. It closes every canceled and
// every expired request (plan 0004): work not done comes back, and so does
// the creation fee unless settleCallerEndCharges settled it first, which
// it does on an end the caller caused or accepted.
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

// The creation fee (settles_on caller_end, plan 0004) settles when the
// request reaches an end the caller caused or accepted: first return,
// completed, caller cancel, account close or expiry. It stays refundable
// on a lob_failure or by_staff cancel, so refundOpenCharges returns it.
export async function settleCallerEndCharges(tx: AppTransaction, requestID: string): Promise<void> {
  await settleLines(tx, requestID, 'caller_end');
}
