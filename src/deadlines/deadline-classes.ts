// The deadline classes a pass runs, in order. Each processes at most the
// pass bound of due items and names its marker granularity; after each,
// the pass puts the class's next marker from the earliest due time left
// (deadline_next_due in deadlines-functions.sql, one branch per class), so
// the chain renews itself and a row needs no marker from its writer once
// any pass has run after it. The order matters where rows refer to each
// other: ledger entries go before the top-ups they name, and a closed
// account's row goes after every row kept with it.
import type { DeadlineGranularity } from '@/deadlines/read-deadline-marker-key';
import type { DeadlinePassDeps } from '@/deadlines/deadline-pass-deps';
import type { DeadlineClassRun } from '@/deadlines/run-due-subjects';
import { expireDueRequests } from '@/deadlines/expire-due-requests';
import { runHoldExpiry } from '@/deadlines/run-hold-expiry';
import { runIntakeRetention } from '@/deadlines/run-intake-retention';
import { runExportRetention } from '@/deadlines/run-export-retention';
import { runRequestRetention } from '@/deadlines/run-request-retention';
import { deleteClosedAccountUsers, deleteReleaseAddresses, deleteSevenYearRows, deleteWindowRows, purgeRows } from '@/deadlines/run-row-retention';

export const DEADLINE_CLASS_NAMES = [
  'request_expiry', 'request_retention', 'intake_retention', 'hold_expiry', 'release_addresses', 'closed_account_users',
  'request_logs', 'events', 'idempotency_keys', 'sessions', 'email_tokens', 'provider_events',
  'purge_custody', 'purge_audit', 'purge_ledger', 'requests_7y', 'top_ups_7y', 'closed_accounts_7y', 'staff_emails_7y', 'account_exports',
] as const;
export type DeadlineClassName = (typeof DEADLINE_CLASS_NAMES)[number];

type DeadlineClass = {
  readonly granularity: DeadlineGranularity;
  readonly runDue: (deps: DeadlinePassDeps, limit: number) => Promise<DeadlineClassRun>;
};

export const DEADLINE_CLASSES: Readonly<Record<DeadlineClassName, DeadlineClass>> = {
  request_expiry: { granularity: 'hour', runDue: expireDueRequests },
  request_retention: { granularity: 'hour', runDue: runRequestRetention },
  intake_retention: { granularity: 'hour', runDue: runIntakeRetention },
  hold_expiry: { granularity: 'hour', runDue: runHoldExpiry },
  release_addresses: { granularity: 'hour', runDue: deleteReleaseAddresses },
  closed_account_users: { granularity: 'hour', runDue: deleteClosedAccountUsers },
  request_logs: { granularity: 'day', runDue: async (deps, limit) => deleteWindowRows(deps, 'request_logs', limit) },
  events: { granularity: 'day', runDue: async (deps, limit) => deleteWindowRows(deps, 'events', limit) },
  idempotency_keys: { granularity: 'day', runDue: async (deps, limit) => deleteWindowRows(deps, 'idempotency_keys', limit) },
  sessions: { granularity: 'day', runDue: async (deps, limit) => deleteWindowRows(deps, 'sessions', limit) },
  email_tokens: { granularity: 'day', runDue: async (deps, limit) => deleteWindowRows(deps, 'email_tokens', limit) },
  provider_events: { granularity: 'day', runDue: async (deps, limit) => deleteWindowRows(deps, 'provider_events', limit) },
  purge_custody: { granularity: 'day', runDue: async (deps, limit) => purgeRows(deps, 'purge_custody', limit) },
  purge_audit: { granularity: 'day', runDue: async (deps, limit) => purgeRows(deps, 'purge_audit', limit) },
  purge_ledger: { granularity: 'day', runDue: async (deps, limit) => purgeRows(deps, 'purge_ledger', limit) },
  requests_7y: { granularity: 'day', runDue: async (deps, limit) => deleteSevenYearRows(deps, 'requests_7y', limit) },
  top_ups_7y: { granularity: 'day', runDue: async (deps, limit) => deleteSevenYearRows(deps, 'top_ups_7y', limit) },
  closed_accounts_7y: { granularity: 'day', runDue: async (deps, limit) => deleteSevenYearRows(deps, 'closed_accounts_7y', limit) },
  staff_emails_7y: { granularity: 'day', runDue: async (deps, limit) => deleteSevenYearRows(deps, 'staff_emails_7y', limit) },
  account_exports: { granularity: 'day', runDue: runExportRetention },
};
