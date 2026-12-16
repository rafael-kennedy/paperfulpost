// What other features need from a signature request: the sealing context
// its personal data, metadata and every stored copy are sealed under
// (R1-9), and its metadata opened.
import { inArray } from 'drizzle-orm';
import { z } from 'zod';
import type { Mode } from '@/accounts/accounts-shared';
import type { AppTransaction } from '@/database/database-contract';
import { createAppError } from '@/errors/app-error';
import { requestsTable } from '@/requests/requests-schema';
import type { SealingContext, VaultClient } from '@/vault/vault-contract';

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

const metadataObjectSchema = z.record(z.string(), z.unknown());

// Sealed JSON from the vault: an object, checked here at the boundary.
export function parseSealedObject(text: string): Record<string, unknown> {
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch (error) {
    throw createAppError('ERR_VAULT_OPEN_FAILED', error);
  }
  return metadataObjectSchema.parse(raw);
}

// A request's metadata; {} when it has none or its data was deleted.
export async function openRequestMetadata(vault: VaultClient, sealing: SealingContext, sealed: string | null): Promise<Record<string, unknown>> {
  if (sealed === null) return {};
  const opened = await vault.openFields(sealing, { metadata: sealed });
  return parseSealedObject(opened['metadata'] ?? '{}');
}
