// The retention classes that delete rows only, each in one transaction of
// at most the pass bound: fixed windows (request logs, events, idempotency
// keys, sessions, email tokens, provider events), release addresses, a
// closed account's users and profile, and the 7-year rows the definer
// functions may delete. The custody chain, the audit log and the ledger
// are append-only to pfp_deadlines: pfp_purge deletes those, held by its
// policies to rows past 7 years whatever it asks for.
import { sql, type SQL } from 'drizzle-orm';
import { z } from 'zod';
import { queryRows, type AppTransaction } from '@/database/database-contract';
import { runAsDeadlines, runAsPurge, type DeadlinePassDeps } from '@/deadlines/deadline-pass-deps';
import type { DeadlineClassRun } from '@/deadlines/run-due-subjects';

const countSchema = z.object({ deleted: z.number().int() });

async function countDeleted(tx: AppTransaction, query: SQL): Promise<DeadlineClassRun> {
  const [row] = await queryRows(tx, query);
  return { processed: countSchema.parse(row).deleted, failed: 0 };
}

export type WindowClass = 'request_logs' | 'events' | 'idempotency_keys' | 'sessions' | 'email_tokens' | 'provider_events';
export type SevenYearClass = 'requests_7y' | 'top_ups_7y' | 'closed_accounts_7y' | 'staff_emails_7y';

export async function deleteWindowRows(deps: DeadlinePassDeps, windowClass: WindowClass, limit: number): Promise<DeadlineClassRun> {
  return runAsDeadlines(deps, async (tx) => countDeleted(tx, sql`select retention_window_delete(${windowClass}, ${limit}) as deleted`));
}

export async function deleteSevenYearRows(deps: DeadlinePassDeps, sevenYearClass: SevenYearClass, limit: number): Promise<DeadlineClassRun> {
  return runAsDeadlines(deps, async (tx) => countDeleted(tx, sql`select retention_seven_year_delete(${sevenYearClass}, ${limit}) as deleted`));
}

export async function deleteReleaseAddresses(deps: DeadlinePassDeps, limit: number): Promise<DeadlineClassRun> {
  return runAsDeadlines(deps, async (tx) => countDeleted(tx, sql`select retention_release_addresses_delete(${limit}) as deleted`));
}

export async function deleteClosedAccountUsers(deps: DeadlinePassDeps, limit: number): Promise<DeadlineClassRun> {
  return runAsDeadlines(deps, async (tx) => countDeleted(tx, sql`select retention_closed_accounts_delete(${limit}) as deleted`));
}

const PURGE_QUERIES = {
  purge_custody: (limit: number) => sql`with gone as (delete from custody_events where id in (
    select id from custody_events where app_custody_purge_due(request_id, created_at) <= app_now() order by created_at limit ${limit}) returning 1)
    select count(*)::int as deleted from gone`,
  purge_audit: (limit: number) => sql`with gone as (delete from audit_events where id in (
    select id from audit_events where at + interval '7 years' <= app_now() order by at limit ${limit}) returning 1)
    select count(*)::int as deleted from gone`,
  purge_ledger: (limit: number) => sql`with gone as (delete from ledger_entries where id in (
    select id from ledger_entries where app_ledger_purge_due(request_id, created_at) <= app_now() order by created_at limit ${limit}) returning 1)
    select count(*)::int as deleted from gone`,
} as const;

export type PurgeClass = keyof typeof PURGE_QUERIES;

export async function purgeRows(deps: DeadlinePassDeps, purgeClass: PurgeClass, limit: number): Promise<DeadlineClassRun> {
  return runAsPurge(deps, async (tx) => countDeleted(tx, PURGE_QUERIES[purgeClass](limit)));
}
