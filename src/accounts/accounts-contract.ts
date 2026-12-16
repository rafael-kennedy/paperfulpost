// What other features read about the key's own account: the wrapped index
// key behind metadata_index, name_hmac and address_hmac (R2-10), and its
// feature flags. RLS lets a key read only its own account row.
import { eq } from 'drizzle-orm';
import type { AppTransaction } from '@/database/database-contract';
import { createAppError } from '@/errors/app-error';
import { accountsTable } from '@/accounts/accounts-schema';
import type { AccountIndexKey } from '@/vault/vault-contract';

export type AccountProfile = { readonly indexKey: AccountIndexKey; readonly features: readonly string[] };

export async function readAccountProfile(tx: AppTransaction, accountID: string): Promise<AccountProfile> {
  const rows = await tx.select({ indexKeyWrapped: accountsTable.indexKeyWrapped, keyVersion: accountsTable.indexKeyVersion, features: accountsTable.features })
    .from(accountsTable).where(eq(accountsTable.id, accountID));
  const account = rows[0];
  if (account === undefined) throw createAppError('ERR_API_KEY_INVALID');
  return { indexKey: { accountID, indexKeyWrapped: account.indexKeyWrapped, keyVersion: account.keyVersion }, features: account.features };
}
