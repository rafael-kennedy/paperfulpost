// Signed receipts and addenda for traceability accounts. Each runs inside
// the caller's transaction, under whichever role may act on the request:
// the database builds the payload from the custody chain, the vault signs
// it with the key of the request's mode, and the database records the JWS
// while the chain is still locked at the head the payload names.
import { sql } from 'drizzle-orm';
import { z } from 'zod';
import { MODES, type Mode } from '@/accounts/accounts-shared';
import { createAppError } from '@/errors/app-error';
import { queryRows, type AppTransaction } from '@/database/database-contract';
import type { VaultClient } from '@/vault/vault-contract';

const payloadSchema = z.object({ final_hash: z.string() }).loose();
const receiptRowSchema = z.object({ mode: z.enum(MODES), payload: payloadSchema });
const addendumRowSchema = receiptRowSchema.extend({ seq: z.number().int() });

// The request's mode as the caller knows it, independently of the
// payload: the vault signs only if the two agree. actingAs is staff for the
// staff Worker's work on a bound request (its staff_* wrappers), account
// otherwise; an addendum may also be signed for the deadlines pass's
// deletion entries (its deadline_* wrappers).
export type ReceiptOwner = { readonly requestID: string; readonly mode: Mode; readonly actingAs?: 'account' | 'staff' };
export type AddendumOwner = Omit<ReceiptOwner, 'actingAs'> & { readonly actingAs?: 'account' | 'staff' | 'deadlines' };

const RECEIPT_FUNCTIONS = {
  account: {
    payload: (id: string) => sql`select mode, payload from receipt_payload(${id})`,
    record: (id: string, jws: string, hash: string) => sql`select receipt_record(${id}, ${jws}, ${hash})`,
  },
  staff: {
    payload: (id: string) => sql`select mode, payload from staff_receipt_payload(${id})`,
    record: (id: string, jws: string, hash: string) => sql`select staff_receipt_record(${id}, ${jws}, ${hash})`,
  },
} as const;

const ADDENDUM_FUNCTIONS = {
  account: {
    addendumPayload: (id: string) => sql`select mode, seq, payload from receipt_addendum_payload(${id})`,
    addendumRecord: (id: string, seq: number, signed: { jws: string; hash: string }) => sql`select receipt_addendum_record(${id}, ${seq}, ${signed.jws}, ${signed.hash})`,
  },
  staff: {
    addendumPayload: (id: string) => sql`select mode, seq, payload from staff_receipt_addendum_payload(${id})`,
    addendumRecord: (id: string, seq: number, signed: { jws: string; hash: string }) => sql`select staff_receipt_addendum_record(${id}, ${seq}, ${signed.jws}, ${signed.hash})`,
  },
  deadlines: {
    addendumPayload: (id: string) => sql`select mode, seq, payload from deadline_receipt_addendum_payload(${id})`,
    addendumRecord: (id: string, seq: number, signed: { jws: string; hash: string }) => sql`select deadline_receipt_addendum_record(${id}, ${seq}, ${signed.jws}, ${signed.hash})`,
  },
} as const;

function requireMode(owner: AddendumOwner, rowMode: Mode): void {
  if (rowMode !== owner.mode) throw createAppError('ERR_RECEIPT_MODE_MISMATCH');
}

// The receipt of a closed request of a traceability account, once.
// Answers whether one was written now.
export async function issueReceipt(tx: AppTransaction, vault: VaultClient, owner: ReceiptOwner): Promise<boolean> {
  const functions = RECEIPT_FUNCTIONS[owner.actingAs ?? 'account'];
  const [raw] = await queryRows(tx, functions.payload(owner.requestID));
  if (raw === undefined) return false;
  const row = receiptRowSchema.parse(raw);
  requireMode(owner, row.mode);
  const jws = await vault.signReceipt({ mode: owner.mode, kind: 'receipt', payload: row.payload });
  await tx.execute(functions.record(owner.requestID, jws, row.payload.final_hash));
  return true;
}

// One addendum for the custody entries appended since the receipt or the
// last addendum; nothing without a receipt or without new entries. Call
// it after appending to a request that may already have its receipt.
export async function signReceiptAddendum(tx: AppTransaction, vault: VaultClient, owner: AddendumOwner): Promise<boolean> {
  const functions = ADDENDUM_FUNCTIONS[owner.actingAs ?? 'account'];
  const [raw] = await queryRows(tx, functions.addendumPayload(owner.requestID));
  if (raw === undefined) return false;
  const row = addendumRowSchema.parse(raw);
  requireMode(owner, row.mode);
  const jws = await vault.signReceipt({ mode: owner.mode, kind: 'addendum', payload: row.payload });
  await tx.execute(functions.addendumRecord(owner.requestID, row.seq, { jws, hash: row.payload.final_hash }));
  return true;
}
