// Opens the api Worker's minute task sweep in production by writing the
// outbox marker it reads (sweepTasks in src/api/consume-task.ts). For
// task rows that no Worker sent: pnpm admin's adjustment to a closed
// account, a re-drive, or rows left after a pfp-tasks outage longer than
// the sweep's window. The sweep then sends them within a minute.
import { OUTBOX_MARKER_KEY } from '@/events/events-contract';
import type { CloudflareAPI } from './production-apis.ts';
import { stopScript } from './production-terminal.ts';

const OUTBOX_NAMESPACE_TITLE = 'pfp-outbox-state';

export async function openTaskSweep(cloudflare: Pick<CloudflareAPI, 'listKVNamespaces' | 'putKVValue'>, now: Date): Promise<void> {
  const namespace = (await cloudflare.listKVNamespaces()).find((candidate) => candidate.title === OUTBOX_NAMESPACE_TITLE)
    ?? stopScript(`No KV namespace ${OUTBOX_NAMESPACE_TITLE}; run pnpm production:provision first.`);
  await cloudflare.putKVValue(namespace.id, OUTBOX_MARKER_KEY, now.toISOString());
}
