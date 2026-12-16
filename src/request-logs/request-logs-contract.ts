// The account's own API calls for GET /v1/request_logs (R1-12, R2-11):
// method, path without its query string, status, request ID and time. No
// bodies, headers or query values, so metadata filters never land here.
import type { Mode } from '@/accounts/accounts-shared';
import type { AppTransaction } from '@/database/database-contract';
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

export async function recordRequestLog(tx: AppTransaction, entry: RequestLogEntry): Promise<void> {
  if (!isLoggedMethod(entry.method)) return;
  await tx.insert(requestLogsTable).values({
    accountID: entry.accountID, mode: entry.mode, apiKeyID: entry.apiKeyID, method: entry.method,
    // The pathname alone: URL drops the query string and fragment.
    path: new URL(entry.url).pathname, status: entry.status, requestRef: entry.requestRef, createdAt: entry.at,
  });
}
