// Expiry: each request past expires_at that is still awaiting its signer
// or requires action moves to expired through the shared transition, one
// request per transaction, which keeps the creation fee and refunds the
// rest, as for any unreturned request, and records
// signature_request.expired.
import { sql } from 'drizzle-orm';
import { z } from 'zod';
import { queryRows } from '@/database/database-contract';
import { transitionSignatureRequest } from '@/requests/requests-contract';
import { enqueueOutboxRows } from '@/webhooks/webhooks-contract';
import { runAsDeadlines, type DeadlinePassDeps } from '@/deadlines/deadline-pass-deps';
import { runDueSubjects, type DeadlineClassRun } from '@/deadlines/run-due-subjects';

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

export async function expireDueRequests(deps: DeadlinePassDeps, limit: number): Promise<DeadlineClassRun> {
  return runDueSubjects(deps, { queue: 'deadlines:request_expiry', list: sql`select id from deadline_expire_due(${limit})` }, expireRequest);
}
