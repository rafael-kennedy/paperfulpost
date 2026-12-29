// The pfp-tasks outbox. Breaks when a task written in a caller's
// transaction is lost because the send after commit failed, when a sweep
// sends a dispatched task again, or when two sweeps in a row send one row
// twice.
import { describe, expect, it } from 'vitest';
import { enqueueTasks, insertSendLetterTask, readPendingTasks, taskMessageSchema, type TaskMessage } from '@/tasks/tasks-contract';
import { useTestApp } from '@/test-utils/setup-app';
import { startScenario } from '@/test-utils/scenario';
import { seedAccount, seedRequest } from '@/seed/scenarios/scenario-builders';
import { MINUTE } from '@/clock/clock-contract';

const app = useTestApp();

describe('task outbox', () => {
  it('re-sends a task whose send failed after commit until the consumer has it', async () => {
    const context = startScenario(app, 41);
    const account = await seedAccount(context);
    const request = await seedRequest(context, account, { status: 'awaiting_signer' });
    const message = await app.transact({ role: 'pfp_app', apiKeyHMAC: account.testKey.hmac }, async (tx) =>
      insertSendLetterTask(tx, { requestID: request.requestID, accountID: account.accountID, mode: 'test' }));
    expect(taskMessageSchema.parse(message)).toEqual({ task: 'send_letter', taskID: message.taskID, requestID: request.requestID });

    const failing = { sendBatch: async () => Promise.reject(new TypeError('queue unavailable')) };
    await expect(enqueueTasks(failing, [message])).resolves.toBeUndefined();

    const sweep = async (): Promise<TaskMessage[]> => app.transact({ role: 'pfp_provider', apiKeyHMAC: null }, async (tx) => readPendingTasks(tx, 10));
    expect(await sweep()).toEqual([]);
    app.clock.advance(MINUTE);
    expect(await sweep()).toEqual([message]);
    expect(await sweep()).toEqual([]);
    app.clock.advance(MINUTE);
    const dispatched = await app.callAs({ role: 'pfp_provider', commit: true, text: 'select task_mark_dispatched($1)', params: [message.taskID] });
    expect(dispatched.code).toBeNull();
    expect(await sweep()).toEqual([]);
  });
});
