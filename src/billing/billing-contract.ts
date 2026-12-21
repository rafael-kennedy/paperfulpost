// Prices from price_list, the lines each request was charged, the
// ledger and the spend budgets. A request stores its own lines, so a
// price change never rewrites one. Test mode charges the same lines and
// writes the same ledger entries, but its balance never refuses a charge.
import { and, eq, inArray, sql } from 'drizzle-orm';
import { z } from 'zod';
import type { Mode } from '@/accounts/accounts-shared';
import { createAppError } from '@/errors/app-error';
import { queryRows, type AppTransaction } from '@/database/database-contract';
import { LEDGER_CREDIT_KINDS, LEDGER_DEBIT_KINDS, requestChargesTable } from '@/billing/billing-schema';
import { taskMessageSchema, type TaskMessage } from '@/tasks/tasks-contract';

type ChargeState = 'refundable' | 'settled' | 'refunded';

type PriceLine = {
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
// unbranded. When the list has a creation_fee row (5 cents),
// that much is carved out of the pages line into its own line, so the
// total is unchanged; it is capped at the pages amount. The fee settles
// on an end the caller caused or accepted (settles_on caller_end) and is
// refunded when we end the request. Lines come back sorted by code, the
// order readRequestPrices reads them, so a quote and its create agree.
// Lines missing from the price list (postage, attestation and hold, whose
// prices are not set yet) are not charged.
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
// every expired request: work not done comes back, and so does
// the creation fee unless settleCharges settled it first at a caller end, which
// it does on an end the caller caused or accepted.
export async function refundOpenCharges(tx: AppTransaction, requestID: string): Promise<void> {
  await tx.update(requestChargesTable).set({ state: 'refunded', refundedAt: sql`app_now()` })
    .where(and(eq(requestChargesTable.requestID, requestID), eq(requestChargesTable.state, 'refundable')));
}

// Settles the refundable lines that settle on this moment:
// - first_return_received: the pages line, when the first return arrives
//   (the transition to processing / received).
// - caller_end: the creation fee, when the request reaches an
//   end the caller caused or accepted: first return, completed, caller
//   cancel, account close or expiry. It stays refundable on a lob_failure
//   or by_staff cancel, so refundOpenCharges returns it.
export async function settleCharges(tx: AppTransaction, requestID: string, settlesOn: 'first_return_received' | 'caller_end'): Promise<void> {
  await tx.update(requestChargesTable).set({ state: 'settled', settledAt: sql`app_now()` })
    .where(and(eq(requestChargesTable.requestID, requestID), eq(requestChargesTable.state, 'refundable'), eq(requestChargesTable.settlesOn, settlesOn)));
}

type LedgerKind = (typeof LEDGER_CREDIT_KINDS)[number] | (typeof LEDGER_DEBIT_KINDS)[number] | 'settle' | 'adjustment';

// cents is signed: its effect on available. A settle entry's cents are the
// positive amount that moved from refundable to settled.
export type LedgerEntryInput = {
  readonly accountID: string;
  readonly mode: Mode;
  readonly kind: LedgerKind;
  readonly cents: number;
  readonly requestID?: string;
  readonly topUpID?: string;
  readonly providerObjectID?: string;
  readonly reason?: string;
};

export type LedgerAppendOutcome = {
  readonly entryID: string;
  readonly availableBefore: number;
  readonly availableAfter: number;
  // A credit to a closed account: send this after commit (enqueueTasks).
  readonly closeTask: TaskMessage | null;
};

const appendRowSchema = z.object({
  entry_id: z.string(), available_before: z.number().int(), available_after: z.number().int(), close_task_id: z.uuid().nullable(),
});

// Appends through ledger_append (billing-functions.sql), which locks the
// account's balance row for the rest of the transaction. A live charge
// past available raises ERR_INSUFFICIENT_BALANCE.
export async function appendLedgerEntry(tx: AppTransaction, entry: LedgerEntryInput): Promise<LedgerAppendOutcome> {
  const rows = await queryRows(tx, sql`select * from ledger_append(${entry.accountID}, ${entry.mode}, ${entry.kind}, ${entry.cents},
    ${entry.requestID ?? null}, ${entry.topUpID ?? null}, ${entry.providerObjectID ?? null}, ${entry.reason ?? null})`);
  const row = appendRowSchema.parse(rows[0]);
  return {
    entryID: row.entry_id,
    availableBefore: row.available_before,
    availableAfter: row.available_after,
    closeTask: row.close_task_id === null ? null : taskMessageSchema.parse({ task: 'close_account', taskID: row.close_task_id, accountID: entry.accountID }),
  };
}

// Budgets with a global cap: letters and address verifications (monthly,
// with a per-account share), auth email (daily, global only) and signer
// email (daily global, monthly per-account share by mode).
export type SpendKind = 'letter' | 'verification' | 'auth_email' | 'signer_email';

export type SpendSlot =
  | { readonly taken: true; readonly alertDue: boolean }
  | { readonly taken: false; readonly refusedBy: 'account' | 'global' };

const spendRowSchema = z.object({ taken: z.boolean(), refused_by: z.enum(['account', 'global']).nullable(), alert_due: z.boolean() });

// Takes one slot through spend_counter_take. A slot taken in a transaction
// that rolls back is given back with it. alertDue is true for exactly the
// take that reached the global alert point this period.
export async function takeSpendSlot(
  tx: AppTransaction,
  slot: { readonly kind: SpendKind; readonly accountID: string | null; readonly mode: Mode },
): Promise<SpendSlot> {
  const rows = await queryRows(tx, sql`select * from spend_counter_take(${slot.kind}, ${slot.accountID}, ${slot.mode})`);
  const row = spendRowSchema.parse(rows[0]);
  if (row.taken) return { taken: true, alertDue: row.alert_due };
  return { taken: false, refusedBy: row.refused_by ?? 'global' };
}
