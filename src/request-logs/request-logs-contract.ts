// The account's own API calls for GET /v1/request_logs:
// method, path without its query string, status, request ID and time. No
// bodies, headers or query values, so metadata filters never land here.
import type { Mode } from '@/accounts/accounts-shared';
import { DAY } from '@/clock/clock-contract';
import type { AppTransaction } from '@/database/database-contract';
import { putDeadlineMarker } from '@/deadlines/deadlines-contract';
import type { MarkerStore } from '@/events/events-contract';
import { requestLogsTable } from '@/request-logs/request-logs-schema';

const LOGGED_METHODS = ['GET', 'POST', 'PUT', 'PATCH', 'DELETE'] as const;
type LoggedMethod = (typeof LOGGED_METHODS)[number];

function isLoggedMethod(method: string): method is LoggedMethod {
  return LOGGED_METHODS.some((logged) => logged === method);
}

export type RequestLogEntry = {
  readonly accountID: string;
  readonly mode: Mode;
  readonly apiKeyID: string;
  readonly method: string;
  readonly url: string;
  readonly status: number;
  readonly requestRef: string;
  readonly at: Date;
};

// A row is kept 7 days; its deletion marker is put before the row commits.
const REQUEST_LOG_RETENTION_MS = 7 * DAY;

export async function recordRequestLog(tx: AppTransaction, deadlines: MarkerStore, entry: RequestLogEntry): Promise<void> {
  if (!isLoggedMethod(entry.method)) return;
  await putDeadlineMarker(deadlines, { dueAt: new Date(entry.at.getTime() + REQUEST_LOG_RETENTION_MS), granularity: 'day' }, entry.at);
  await tx.insert(requestLogsTable).values({
    accountID: entry.accountID, mode: entry.mode, apiKeyID: entry.apiKeyID, method: entry.method,
    // The pathname alone: URL drops the query string and fragment.
    path: new URL(entry.url).pathname, status: entry.status, requestRef: entry.requestRef, createdAt: entry.at,
  });
}
