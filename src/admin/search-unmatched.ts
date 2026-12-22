// An admin's unmatched mail: the list, a claim, the bounded search by
// exact signer name and page count, and the return to the scan step.
// The search costs one query, one vault call for at most
// UNMATCHED_MAX_ACCOUNTS accounts' name HMACs, and one query for the
// matches; past the bound it answers too_many_candidates and searches
// nothing, so the admin narrows it.
import { sql } from 'drizzle-orm';
import { z } from 'zod';
import { UNMATCHED_MAX_ACCOUNTS, type UnmatchedSearchResult, type unmatchedIntakeSchema } from '@/admin/admin-shared';
import { queryRows } from '@/database/database-contract';
import { runStaffTransaction, type StaffCall } from '@/staff/staff-contract';

const timestampSchema = z.union([z.string(), z.date()]).transform((value) => new Date(value).toISOString());
const unmatchedRowSchema = z.object({
  intake_id: z.string(), created_at: timestampSchema, scan_page_count: z.number().int(), held: z.boolean(), held_by_me: z.boolean(),
});
const candidateRowSchema = z.object({ account_id: z.string(), index_key_wrapped: z.string(), key_version: z.number().int() });
const matchRowSchema = z.object({ request_id: z.string(), account_id: z.string(), created_at: timestampSchema });

export async function listUnmatched(call: StaffCall): Promise<z.infer<typeof unmatchedIntakeSchema>[]> {
  const rows = await runStaffTransaction(call.deps, call.login, async (tx) => queryRows(tx, sql`select * from staff_unmatched_list()`));
  return rows.map((row) => {
    const parsed = unmatchedRowSchema.parse(row);
    return { intake_id: parsed.intake_id, created: parsed.created_at, scan_page_count: parsed.scan_page_count, held: parsed.held, held_by_me: parsed.held_by_me };
  });
}

export async function claimUnmatched(call: StaffCall, intakeID: string): Promise<void> {
  await runStaffTransaction(call.deps, call.login, async (tx) => queryRows(tx, sql`select staff_claim_unmatched(${intakeID})`));
}

export async function reopenUnmatched(call: StaffCall, intakeID: string): Promise<void> {
  await runStaffTransaction(call.deps, call.login, async (tx) => queryRows(tx, sql`select staff_unmatched_reopen(${intakeID})`));
}

type Search = { readonly intakeID: string; readonly signerName: string; readonly pageCount: number };

// Two transactions with the vault call between them, so no transaction
// waits on the vault; each checks the admin's claim on the intake again.
export async function searchUnmatched(call: StaffCall, search: Search): Promise<UnmatchedSearchResult> {
  const { deps } = call;
  const candidates = (await runStaffTransaction(deps, call.login, async (tx) =>
    queryRows(tx, sql`select * from staff_unmatched_candidates(${search.intakeID}, ${search.pageCount}::integer)`))).map((row) => candidateRowSchema.parse(row));
  if (candidates.length > UNMATCHED_MAX_ACCOUNTS) return { result: 'too_many_candidates' };
  if (candidates.length === 0) return { result: 'searched', matches: [] };
  const hmacs = await deps.vault.computeIndexHMACAcrossAccounts(
    candidates.map((row) => ({ accountID: row.account_id, indexKeyWrapped: row.index_key_wrapped, keyVersion: row.key_version })),
    ['name', search.signerName],
  );
  const pairs = candidates.map((row, index) => ({ account_id: row.account_id, name_hmac: hmacs[index] ?? '' }));
  const matches = await runStaffTransaction(deps, call.login, async (tx) =>
    queryRows(tx, sql`select * from staff_unmatched_matches(${search.intakeID}, ${search.pageCount}::integer, ${JSON.stringify(pairs)}::jsonb)`));
  return {
    result: 'searched',
    matches: matches.map((row) => {
      const match = matchRowSchema.parse(row);
      return { request_id: match.request_id, account_id: match.account_id, created: match.created_at };
    }),
  };
}
