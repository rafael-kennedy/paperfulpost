// An admin's account work: suspension through the account freeze, the list of
// refunds owed by hand, and test accounts made in the console. A test
// account's index key is generated and wrapped by the vault, and its key
// hashed here with API_KEY_PEPPER, so no KEK leaves the vault.
import { sql } from 'drizzle-orm';
import { z } from 'zod';
import { API_KEY_PREFIXES } from '@/accounts/accounts-shared';
import type { SUSPENSION_REASON_CODES, RefundOwedItem } from '@/admin/admin-shared';
import { computeHMAC, createPublicID, generateRandomToken } from '@/crypto/crypto-contract';
import { queryRows } from '@/database/database-contract';
import { runStaffTransaction, type StaffCall } from '@/staff/staff-contract';

const changedRowSchema = z.object({ changed: z.boolean() });
const refundOwedRowSchema = z.object({
  entry_id: z.string(), account_id: z.string(), cents: z.number().int(), top_up_id: z.string().nullable(),
  provider_object_id: z.string().nullable(), created_at: z.union([z.string(), z.date()]),
});
const keyRowSchema = z.object({ key_id: z.string() });

type Suspension = { readonly accountID: string; readonly reasonCode: (typeof SUSPENSION_REASON_CODES)[number] };

export async function suspendAccount(call: StaffCall, suspension: Suspension): Promise<boolean> {
  const rows = await runStaffTransaction(call.deps, call.login, async (tx) =>
    queryRows(tx, sql`select staff_suspend_account(${suspension.accountID}, ${suspension.reasonCode}) as changed`));
  return changedRowSchema.parse(rows[0]).changed;
}

export async function unsuspendAccount(call: StaffCall, accountID: string): Promise<boolean> {
  const rows = await runStaffTransaction(call.deps, call.login, async (tx) => queryRows(tx, sql`select staff_unsuspend_account(${accountID}) as changed`));
  return changedRowSchema.parse(rows[0]).changed;
}

export async function readRefundsOwed(call: StaffCall): Promise<RefundOwedItem[]> {
  const rows = await runStaffTransaction(call.deps, call.login, async (tx) => queryRows(tx, sql`select * from staff_refund_owed_list()`));
  return rows.map((row) => {
    const entry = refundOwedRowSchema.parse(row);
    return {
      entry_id: entry.entry_id, account_id: entry.account_id, amount_cents: entry.cents, top_up_id: entry.top_up_id,
      refund_id: entry.provider_object_id, created: new Date(entry.created_at).toISOString(),
    };
  });
}

export type TestAccount = { readonly accountID: string; readonly keyID: string; readonly rawKey: string };

// The raw key is answered once and never stored.
export async function createTestAccount(call: StaffCall, name: string): Promise<TestAccount> {
  const { deps } = call;
  const accountID = createPublicID('acct');
  const { indexKeyWrapped } = await deps.vault.createAccountIndexKey(accountID);
  const rawKey = `${API_KEY_PREFIXES.test}${generateRandomToken()}`;
  const keyHMAC = await computeHMAC(deps.secrets.apiKeyPepper, rawKey);
  const rows = await runStaffTransaction(deps, call.login, async (tx) =>
    queryRows(tx, sql`select staff_create_test_account(${accountID}, ${name}, ${indexKeyWrapped}, ${keyHMAC}, ${rawKey.slice(-4)}) as key_id`));
  return { accountID, keyID: keyRowSchema.parse(rows[0]).key_id, rawKey };
}
