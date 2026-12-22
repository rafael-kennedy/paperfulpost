// Expiry: each request past expires_at that is still awaiting its signer
// or requires action moves to expired through the shared transition, one
// request per transaction, which keeps the creation fee and refunds the
// rest, as for any unreturned request, and records
// signature_request.expired. A request that fails is logged and left due,
// so the class's next marker names the next hour and the following pass
// tries it again.
import { sql } from 'drizzle-orm';
import { z } from 'zod';
import { queryRows } from '@/database/database-contract';
import { toAppError } from '@/errors/app-error';
import { logDebugCause, logEvent } from '@/logging/logging-contract';
import { transitionSignatureRequest } from '@/requests/requests-contract';
import { enqueueOutboxRows } from '@/webhooks/webhooks-contract';
import { runAsDeadlines, type DeadlinePassDeps } from '@/deadlines/deadline-pass-deps';

const dueSchema = z.object({ id: z.string() });
const boundSchema = z.object({ bound: z.boolean() });

async function expireRequest(deps: DeadlinePassDeps, requestID: string): Promise<void> {
  const outboxIDs = await runAsDeadlines(deps, async (tx) => {
    const [row] = await queryRows(tx, sql`select deadline_request_bind(${requestID}) as bound`);
    if (!boundSchema.parse(row).bound) return [];
    const recorded = await transitionSignatureRequest(tx, deps, { requestID, status: 'expired', statusDetail: null, outcome: null, source: 'deadline' });
    return [recorded.outboxID];
  });
  await enqueueOutboxRows(deps.queue, outboxIDs);
}

export async function expireDueRequests(deps: DeadlinePassDeps, limit: number): Promise<{ readonly processed: number; readonly failed: number }> {
  const due = await runAsDeadlines(deps, async (tx) => queryRows(tx, sql`select id from deadline_expire_due(${limit})`));
  let failed = 0;
  for (const row of due) {
    try {
      await expireRequest(deps, dueSchema.parse(row).id);
    } catch (error) {
      failed += 1;
      logEvent({ level: 'error', code: toAppError(error).code, queue: 'deadlines:request_expiry' });
      logDebugCause(error);
    }
  }
  return { processed: due.length, failed };
}
