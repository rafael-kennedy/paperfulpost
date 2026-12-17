// paperful logs tail: the account's recent API calls from
// /v1/request_logs (method, path, status, request ID; no bodies). With
// --follow it keeps polling and prints each new call once.
import { parseArgs } from 'node:util';
import type { RequestLog } from './paperful-client.ts';
import { CONNECTION_OPTIONS, guardAPI, isFailure, resolveClient } from './cli-client.ts';
import type { CLIEnvironment, CLIFailure } from './cli-environment.ts';

function formatLog(log: RequestLog): string {
  return `${log.created} ${log.method.padEnd(6)} ${log.path} ${String(log.status)} ${log.request_id}`;
}

export async function runLogsTail(args: readonly string[], environment: CLIEnvironment): Promise<CLIFailure | null> {
  const { values } = parseArgs({ args: [...args], options: { ...CONNECTION_OPTIONS, follow: { type: 'boolean' }, limit: { type: 'string' } } });
  const limit = Number(values.limit ?? '20');
  if (!Number.isInteger(limit) || limit < 1 || limit > 100) return { kind: 'usage', message: '--limit is a whole number from 1 to 100.' };
  const connection = await resolveClient(environment, values);
  if (isFailure(connection)) return connection;
  const seen = new Set<string>();
  const printNew = async (): Promise<void> => {
    // Newest first from the API; printed oldest first.
    const page = await connection.client.requestLogs.list({ limit }).page();
    for (const log of [...page.data].reverse()) {
      if (!seen.has(log.id)) environment.out(formatLog(log));
      seen.add(log.id);
    }
  };
  return guardAPI(async () => {
    await printNew();
    while (values.follow === true && !environment.signal.aborted) {
      await environment.sleep(2000, environment.signal);
      await printNew();
    }
  });
}
