// The dashboard's account close, per mode. GET /account_close lists the
// originals still held for this mode, with any release, so a tracked
// return can be asked for and confirmed before close: none is offered
// after it. POST /account_close needs a step-up in the last 10 minutes;
// it sets the account closing, revokes every key and session (this one
// included) and sends the close_account task, which cancels, refunds and
// closes (run-close-account-task.ts).
import { sql } from 'drizzle-orm';
import { Hono } from 'hono';
import { z } from 'zod';
import { readAccountScope, runAccountTransaction, type APIHonoEnv } from '@/api-kit/api-context';
import { queryRows } from '@/database/database-contract';
import { touchOutboxMarker } from '@/events/events-contract';
import { clearSessionToken } from '@/http/http-contract';
import { enqueueTasks, taskMessageSchema } from '@/tasks/tasks-contract';

const heldSchema = z.object({ request_id: z.string(), release_id: z.string().nullable(), release_status: z.string().nullable() });
const taskSchema = z.object({ task_id: z.uuid() });

export function createAccountCloseRoutes() {
  const app = new Hono<APIHonoEnv>();
  app.get('/account_close', async (c) => {
    const rows = await runAccountTransaction(readAccountScope(c), async (tx) => queryRows(tx, sql`
      select request_id, release_id, release_status from originals where status = 'held' order by request_id`));
    const originals = rows.map((row) => heldSchema.parse(row)).map((held) => ({
      signature_request: held.request_id,
      release: held.release_id === null ? null : { id: held.release_id, status: held.release_status },
    }));
    return c.json({ object: 'account_close_check', held_originals: originals }, 200);
  });
  app.post('/account_close', async (c) => {
    const scope = readAccountScope(c);
    const taskID = await runAccountTransaction(scope, async (tx) => {
      const [row] = await queryRows(tx, sql`select account_close_begin() as task_id`);
      return taskSchema.parse(row).task_id;
    });
    await touchOutboxMarker(scope.deps.outboxMarker, scope.deps.clock.now());
    await enqueueTasks(scope.deps.tasks, [taskMessageSchema.parse({ task: 'close_account', taskID, accountID: scope.principal.accountID })]);
    clearSessionToken(c, scope.deps.appEnv);
    return c.json({ object: 'account_close', id: scope.principal.accountID, close_state: 'closing' }, 202);
  });
  return app;
}
