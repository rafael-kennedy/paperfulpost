import type { receiptAddendaTable, receiptsTable } from '@/receipts/receipts-schema';
import type { Rng } from '@/seed/create-rng';
import { daysAfterSeed } from '@/seed/seed-instant';

export type ReceiptRow = typeof receiptsTable.$inferInsert;
export type ReceiptAddendumRow = typeof receiptAddendaTable.$inferInsert;

type Owner = { readonly requestID: string; readonly accountID: string };

function generateHash(rng: Rng): string {
  return Array.from({ length: 64 }, () => rng.integer(0, 15).toString(16)).join('');
}

const BASE64URL = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_';

// A synthetic compact JWS: the right shape, verifying against no key.
function generateJWS(rng: Rng): string {
  const part = (length: number): string => Array.from({ length }, () => BASE64URL.charAt(rng.integer(0, BASE64URL.length - 1))).join('');
  return `${part(rng.integer(40, 80))}.${part(rng.integer(200, 2000))}.${part(86)}`;
}

// A receipt over a chain of a few to a few dozen custody entries.
export function generateReceipt(overrides: Partial<ReceiptRow> & Owner, rng: Rng): ReceiptRow {
  return {
    mode: 'test',
    jws: generateJWS(rng),
    finalHash: generateHash(rng),
    throughSeq: rng.integer(3, 40),
    createdAt: daysAfterSeed(-rng.integer(0, 30)),
    ...overrides,
  };
}

// An addendum continuing a receipt: seq 1 unless overridden, through a
// seq past the receipt's.
export function generateReceiptAddendum(overrides: Partial<ReceiptAddendumRow> & Owner, rng: Rng): ReceiptAddendumRow {
  return {
    seq: 1,
    mode: 'test',
    jws: generateJWS(rng),
    finalHash: generateHash(rng),
    throughSeq: rng.integer(41, 60),
    createdAt: daysAfterSeed(-rng.integer(0, 30)),
    ...overrides,
  };
}
