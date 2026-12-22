// paperfulpost logs tail: the account's recent API calls from
// /v1/request_logs (method, path, status, request ID; no bodies). With
// --follow it keeps polling and prints each new call once, on listen's
// schedule (poll-schedule.ts): every 2 seconds, every 30 seconds
// after 5 minutes with no new call, and it stops after 8 hours with none.
import { parseArgs } from 'node:util';
import type { RequestLog } from './paperful-client.ts';
import { CONNECTION_OPTIONS, guardAPI, isFailure, resolveClient } from './cli-client.ts';
import type { CLIEnvironment, CLIFailure } from './cli-environment.ts';
import { decidePoll } from './poll-schedule.ts';

function formatLog(log: RequestLog): string {
  return `${log.created} ${log.method.padEnd(6)} ${log.path} ${String(log.status)} ${log.request_id}`;
}

// Each poll is itself a logged call; it does not count as activity, or
// --follow would never go idle.
function isOwnPoll(log: RequestLog): boolean {
  return log.method === 'GET' && log.path === '/v1/request_logs';
}

export async function runLogsTail(args: readonly string[], environment: CLIEnvironment): Promise<CLIFailure | null> {
  const { values } = parseArgs({ args: [...args], options: { ...CONNECTION_OPTIONS, follow: { type: 'boolean' }, limit: { type: 'string' } } });
  const limit = Number(values.limit ?? '20');
  if (!Number.isInteger(limit) || limit < 1 || limit > 100) return { kind: 'usage', message: '--limit is a whole number from 1 to 100.' };
  const connection = await resolveClient(environment, values);
  if (isFailure(connection)) return connection;
  const seen = new Set<string>();
  let lastActivityAt = environment.nowMilliseconds();
  const printNew = async (): Promise<void> => {
    // Newest first from the API; printed oldest first.
    const page = await connection.client.requestLogs.list({ limit }).page();
    for (const log of [...page.data].reverse()) {
      if (seen.has(log.id)) continue;
      seen.add(log.id);
      environment.out(formatLog(log));
      if (!isOwnPoll(log)) lastActivityAt = environment.nowMilliseconds();
    }
  };
  return guardAPI(async () => {
    await printNew();
    while (values.follow === true && !environment.signal.aborted) {
      const decision = decidePoll(environment.nowMilliseconds() - lastActivityAt);
      if (decision.stop) {
        environment.out('No API calls for 8 hours; stopping. Run `paperfulpost logs tail --follow` again to resume.');
        return;
      }
      await environment.sleep(decision.waitMilliseconds, environment.signal);
      await printNew();
    }
  });
}
