// What other features need from a signature request: the sealing context
// its personal data, metadata and every stored copy are sealed under
// (R1-9).
import { inArray } from 'drizzle-orm';
import { z } from 'zod';
import type { Mode } from '@/accounts/accounts-shared';
import type { AppTransaction } from '@/database/database-contract';
import { requestsTable } from '@/requests/requests-schema';
import type { SealingContext } from '@/vault/vault-contract';

export function toRequestSealing(row: { readonly id: string; readonly accountID: string; readonly mode: Mode; readonly dataKeyWrapped: string; readonly keyVersion: number }): SealingContext {
  return { accountID: row.accountID, mode: row.mode, subjectID: row.id, dataKeyWrapped: row.dataKeyWrapped, keyVersion: row.keyVersion };
}

const modeSchema = z.enum(['test', 'live']);

// The sealing context of each listed request this key can see.
export async function readRequestSealings(tx: AppTransaction, requestIDs: readonly string[]): Promise<ReadonlyMap<string, SealingContext>> {
  if (requestIDs.length === 0) return new Map();
  const rows = await tx.select({
    id: requestsTable.id, accountID: requestsTable.accountID, mode: requestsTable.mode,
    dataKeyWrapped: requestsTable.dataKeyWrapped, keyVersion: requestsTable.keyVersion,
  }).from(requestsTable).where(inArray(requestsTable.id, [...requestIDs]));
  return new Map(rows.map((row) => [row.id, toRequestSealing({ ...row, mode: modeSchema.parse(row.mode) })]));
}
