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
import { recordEvent, type EventDeps, type RecordedEvent } from '@/events/events-contract';
import { API_VERSION } from '@/events/events-shared';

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

// What a request asks for that has a price. mail is true for a mailed
// delivery: the letter costs the same with or without a return envelope.
export type PriceOptions = {
  readonly mode: Mode;
  readonly pageCount: number;
  readonly branding: 'standard' | 'unbranded';
  readonly attestation: boolean;
  readonly holdDays: number | null;
  readonly mail: boolean;
};

// The events a refundable line settles on. The staff paths fire
// attestation_done, hold_filed and release_accepted; lob_accepted is the
// letter's.
export type SettleEvent = 'first_return_received' | 'caller_end' | 'lob_accepted' | 'attestation_done' | 'hold_filed' | 'release_accepted';

type LineAsked = { readonly code: string; readonly quantity: number; readonly settlesOn: SettleEvent };

function pushListedLine(lines: PriceLine[], list: ReadonlyMap<string, number>, asked: LineAsked): void {
  const unit = list.get(asked.code);
  if (unit === undefined) return;
  lines.push({ code: asked.code, quantity: asked.quantity, unitAmount: unit, amount: unit * asked.quantity, state: 'refundable', settlesOn: asked.settlesOn });
}

// $0.50 a page with a $2.00 minimum, as one "pages" line. When the list
// has a creation_fee row (5 cents), that much is carved out of the pages
// line into its own line, so the total is unchanged; it is capped at the
// pages amount. The fee settles on an end the caller caused or accepted
// (settles_on caller_end) and is refunded when we end the request.
function pushPagesLines(lines: PriceLine[], list: ReadonlyMap<string, number>, pageCount: number): void {
  const perPage = list.get('pages');
  if (perPage === undefined) throw createAppError('ERR_CONFIG_INVALID');
  const pagesAmount = Math.max(perPage * pageCount, list.get('minimum') ?? 0);
  const fee = Math.min(list.get('creation_fee') ?? 0, pagesAmount);
  lines.push({ code: 'pages', quantity: pageCount, unitAmount: perPage, amount: pagesAmount - fee, state: 'refundable', settlesOn: 'first_return_received' });
  if (fee > 0) lines.push({ code: 'creation_fee', quantity: 1, unitAmount: fee, amount: fee, state: 'refundable', settlesOn: 'caller_end' });
}

const HOLD_DAYS_PER_YEAR = 365;
const LETTER_PAGES_INCLUDED = 3;

// The letter: one outbound_letter, which covers the return envelope when
// asked and the first 3 pages of the caller's document, and an
// outbound_page for each page after those. Our own sheets (Lob's address
// page, the cover sheet, an appended signature page, the unbranded return
// sheet) are not counted, so a quote and its create agree.
function pushMailLines(lines: PriceLine[], list: ReadonlyMap<string, number>, options: PriceOptions): void {
  if (!options.mail) return;
  pushListedLine(lines, list, { code: 'outbound_letter', quantity: 1, settlesOn: 'lob_accepted' });
  const extraPages = options.pageCount - LETTER_PAGES_INCLUDED;
  if (extraPages > 0) pushListedLine(lines, list, { code: 'outbound_page', quantity: extraPages, settlesOn: 'lob_accepted' });
}

// Every line a create charges, each read from the price list and charged
// only when the list has it: pages and the creation fee, unbranded,
// attestation, the hold by the year begun (hold for the first year,
// hold_further_year for each year begun after it, so hold_days 400 is one
// of each), and the letter. Lines come back sorted by code, the order
// readRequestPrices reads them, so a quote and its create agree.
export function priceRequest(list: ReadonlyMap<string, number>, options: PriceOptions): Price {
  const lines: PriceLine[] = [];
  pushPagesLines(lines, list, options.pageCount);
  if (options.branding === 'unbranded') pushListedLine(lines, list, { code: 'unbranded', quantity: 1, settlesOn: 'first_return_received' });
  if (options.attestation) pushListedLine(lines, list, { code: 'attestation', quantity: 1, settlesOn: 'attestation_done' });
  if (options.holdDays !== null) {
    pushListedLine(lines, list, { code: 'hold', quantity: 1, settlesOn: 'hold_filed' });
    const furtherYears = Math.ceil(options.holdDays / HOLD_DAYS_PER_YEAR) - 1;
    if (furtherYears > 0) pushListedLine(lines, list, { code: 'hold_further_year', quantity: furtherYears, settlesOn: 'hold_filed' });
  }
  pushMailLines(lines, list, options);
  return toPrice(lines);
}

// The release of a held original (charged through chargeAccount when the
// account user confirms the release): the release fee and its postage,
// the published price of the USPS Priority Mail Flat Rate Envelope staff
// ship it in, each if the list has it, settling when the release is
// accepted for mailing.
export function priceRelease(list: ReadonlyMap<string, number>): Price {
  const lines: PriceLine[] = [];
  pushListedLine(lines, list, { code: 'release', quantity: 1, settlesOn: 'release_accepted' });
  pushListedLine(lines, list, { code: 'release_postage', quantity: 1, settlesOn: 'release_accepted' });
  return toPrice(lines);
}

// An extension of a held original: the further-year price by the year
// begun, on a hold_extension line of its own (a hold may be extended more
// than once). Only a hold created with a first year can be extended, so
// every extension year is a further year. It settles on hold_filed like
// the hold: the paper is already in its sleeve, so it settles at once.
export function priceHoldExtension(list: ReadonlyMap<string, number>, days: number): Price {
  const unit = list.get('hold_further_year');
  if (unit === undefined) return toPrice([]);
  const quantity = Math.ceil(days / HOLD_DAYS_PER_YEAR);
  return toPrice([{ code: 'hold_extension', quantity, unitAmount: unit, amount: unit * quantity, state: 'refundable', settlesOn: 'hold_filed' }]);
}

function toPrice(lines: PriceLine[]): Price {
  lines.sort((a, b) => (a.code < b.code ? -1 : 1));
  return { currency: 'usd', total: lines.reduce((sum, line) => sum + line.amount, 0), lines };
}

type ChargeOwner = { readonly requestID: string; readonly accountID: string; readonly mode: Mode; readonly now: Date };

async function insertRequestCharges(tx: AppTransaction, owner: ChargeOwner, price: Price): Promise<void> {
  if (price.lines.length === 0) return;
  await tx.insert(requestChargesTable).values(price.lines.map((line) => ({
    requestID: owner.requestID, accountID: owner.accountID, mode: owner.mode, line: line.code, quantity: line.quantity,
    unitCents: line.unitAmount, cents: line.amount, state: line.state, settlesOn: line.settlesOn, createdAt: owner.now,
  })));
}

const availableRowSchema = z.object({ available: z.number().int() });

// The cached available balance of the transaction's account and mode, 0
// before its first ledger entry. A read: ledger_append re-checks under
// the lock.
export async function readAvailableBalance(tx: AppTransaction): Promise<number> {
  const rows = await queryRows(tx, sql`select coalesce(sum(available_cents), 0)::int as available from account_balances`);
  return availableRowSchema.parse(rows[0]).available;
}

// A live price the balance cannot cover is refused before any paid work
// (stamping, verification, a letter); test mode is free.
export function checkBalanceCovers(available: number, charge: { readonly mode: Mode; readonly price: Price }): void {
  if (charge.mode === 'live' && available < charge.price.total) throw createAppError('ERR_INSUFFICIENT_BALANCE');
}

// Stores the request's lines and appends one charge entry for their total
// through ledger_append, which refuses a live charge past available and
// any charge of a frozen account. Settling and refunding a line writes its
// own entry (the request_charges trigger in billing-functions.sql). Returns
// the balance.low event if this charge crossed the threshold, for the
// caller to send after commit.
export async function chargeAccount(tx: AppTransaction, deps: EventDeps, charge: { readonly owner: ChargeOwner; readonly price: Price }): Promise<RecordedEvent | null> {
  const { owner, price } = charge;
  await insertRequestCharges(tx, owner, price);
  if (price.total === 0) return null;
  const outcome = await appendLedgerEntry(tx, { accountID: owner.accountID, mode: owner.mode, kind: 'charge', cents: -price.total, requestID: owner.requestID });
  return recordBalanceLow(tx, deps, { accountID: owner.accountID, mode: owner.mode, outcome });
}

const thresholdRowSchema = z.object({ low_balance_cents: z.number().int().nullable() });

// balance.low, once per crossing: when an append takes available from at
// or above the account's threshold to below it. Later debits below the
// threshold record nothing until a credit lifts it back. No threshold, no
// event. Every debit path calls it with its append's outcome: charges
// here, disputes from the Stripe webhook, refunds to card from close.
export async function recordBalanceLow(
  tx: AppTransaction,
  deps: EventDeps,
  append: { readonly accountID: string; readonly mode: Mode; readonly outcome: Pick<LedgerAppendOutcome, 'availableBefore' | 'availableAfter'> },
): Promise<RecordedEvent | null> {
  const { availableBefore, availableAfter } = append.outcome;
  if (availableAfter >= availableBefore) return null;
  const rows = await queryRows(tx, sql`select low_balance_cents from accounts where id = ${append.accountID}`);
  const threshold = thresholdRowSchema.parse(rows[0]).low_balance_cents;
  if (threshold === null || availableBefore < threshold || availableAfter >= threshold) return null;
  return recordEvent(tx, deps, { type: 'balance.low', owner: { accountID: append.accountID, mode: append.mode }, objectID: append.accountID, apiVersion: API_VERSION, request: null });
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

// Refunds the refundable lines that settle on this moment, once it can no
// longer come: attestation_done when a request completes without the
// attestation it ordered (a refusal, or a transition that skips it).
export async function refundChargesSettlingOn(tx: AppTransaction, requestID: string, settlesOn: SettleEvent): Promise<void> {
  await tx.update(requestChargesTable).set({ state: 'refunded', refundedAt: sql`app_now()` })
    .where(and(eq(requestChargesTable.requestID, requestID), eq(requestChargesTable.state, 'refundable'), eq(requestChargesTable.settlesOn, settlesOn)));
}

// Settles the refundable lines that settle on this moment. Each line
// settled or refunded writes its ledger entry through the request_charges
// trigger, whichever role moves it.
// - first_return_received: the pages line, when the first return arrives
//   (the transition to processing / received).
// - lob_accepted: the letter's lines, once the letter is in the mail.
// - caller_end: the creation fee, when the request reaches an
//   end the caller caused or accepted: first return, completed, caller
//   cancel, account close or expiry. It stays refundable on a lob_failure
//   or by_staff cancel, so refundOpenCharges returns it.
export async function settleCharges(tx: AppTransaction, requestID: string, settlesOn: SettleEvent): Promise<void> {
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

const ledgerPageRowSchema = z.object({
  id: z.string(), created_at: z.coerce.date(), kind: z.string(), cents: z.number().int(),
  request_id: z.string().nullable(), top_up_id: z.string().nullable(), reason: z.string().nullable(),
});
export type LedgerPageRow = z.infer<typeof ledgerPageRowSchema>;

// The account's ledger in this mode, oldest first, after the given entry:
// for the account export, under the caller's RLS.
export async function readLedgerPage(
  tx: AppTransaction,
  page: { readonly limit: number; readonly after: { readonly createdAt: Date; readonly id: string } | null },
): Promise<LedgerPageRow[]> {
  const cursor = page.after === null ? sql`true` : sql`(created_at, id) > (${page.after.createdAt.toISOString()}::timestamptz, ${page.after.id})`;
  const rows = await queryRows(tx, sql`select id, created_at, kind, cents, request_id, top_up_id, reason from ledger_entries
    where ${cursor} order by created_at, id limit ${page.limit}`);
  return rows.map((row) => ledgerPageRowSchema.parse(row));
}
