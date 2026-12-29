// Node-only. Fails a deploy while any Logpush job exports Workers trace
// events: the log destination would be a processor of personal data that
// nobody approved, and request paths may hold signer link IDs.
import type { CloudflareAPI } from './production-apis.ts';
import type { Printer } from './production-database.ts';

const TRACE_EVENTS_DATASET = 'workers_trace_events';

// A disabled job fails too: it can be turned on without a deploy.
export async function reportLogpush(cloudflare: CloudflareAPI, print: Printer): Promise<boolean> {
  const exporting = (await cloudflare.listLogpushJobs()).filter((logpush) => logpush.dataset === TRACE_EVENTS_DATASET);
  if (exporting.length === 0) {
    print('Logpush: no job exports Workers trace events.');
    return true;
  }
  for (const logpush of exporting) print(`Logpush job ${String(logpush.id)} (${logpush.name ?? 'unnamed'}) exports Workers trace events; delete it (Cloudflare dashboard, Analytics & Logs, Logpush).`);
  return false;
}
