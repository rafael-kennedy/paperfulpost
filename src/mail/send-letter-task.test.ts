// The send_letter task over Lob's API, answered by a mocked fetch. Breaks
// when a rejected letter keeps the caller's money or its monthly slot,
// when a failure that may pass refunds or prints twice, when a task lost
// after commit is never sent, or when a re-drive past Lob's idempotency
// window posts a second letter.
import { describe, expect, it } from 'vitest';
import { DAY, HOUR, MINUTE } from '@/clock/clock-contract';
import { readTaskRetryDelaySeconds, sweepTasks } from '@/api/consume-task';
import { seedAccount, seedAPIKey, seedPriceList } from '@/seed/scenarios/scenario-builders';
import { seedLiveReadiness } from '@/seed/scenarios/seed-live-readiness';
import { makePlainPDF, pdfBlob } from '@/test-utils/make-documents';
import { startScenario } from '@/test-utils/scenario';
import { useTestApp } from '@/test-utils/setup-app';
import { createTestClient, type TestClient } from '@/test-utils/test-client';

const app = useTestApp();

const LETTERS_URL = 'https://api.lob.com/v1/letters';
const VERIFY_URL = 'https://api.lob.com/v1/us_verifications';

async function arrangeLive(seed: number): Promise<{ client: TestClient; accountID: string }> {
  await app.sql('update platform_settings set live_mode_enabled = true where id = 1');
  const context = startScenario(app, seed);
  await seedPriceList(context);
  const account = await seedAccount(context);
  const liveKey = await seedAPIKey(context, account, 'live');
  await seedLiveReadiness(context, account, { topUpCents: 10_000 });
  app.fetcher.handlers.set(VERIFY_URL, () => Response.json({ deliverability: 'deliverable' }));
  return { client: createTestClient(app, liveKey.raw), accountID: account.accountID };
}

async function createMailed(client: TestClient): Promise<string> {
  const form = new FormData();
  form.set('file', pdfBlob(makePlainPDF(1)));
  for (const [key, value] of Object.entries({
    delivery: 'mail_with_return_envelope', 'signer[name]': 'Test Signer', 'signer[address][line1]': '1 Synthetic Way',
    'signer[address][city]': 'Testville', 'signer[address][state]': 'KY', 'signer[address][postal_code]': '40403',
  })) form.set(key, value);
  const response = await client.post('/v1/signature_requests', { form });
  expect(response.body).toMatchObject({ status: 'awaiting_signer', status_detail: 'printing' });
  return String(response.body['id']);
}

// Lob's answers to each letter post, in order; the last repeats.
function answerLetters(answers: readonly (() => Response)[]): () => Request[] {
  let next = 0;
  app.fetcher.handlers.set(LETTERS_URL, () => {
    const answer = answers[Math.min(next, answers.length - 1)];
    next += 1;
    if (answer === undefined) throw new TypeError('no answer');
    return answer();
  });
  return () => app.fetcher.requests.filter((request) => request.url === LETTERS_URL && request.method === 'POST');
}

// Each delivery of the queue, then the clock moved past its retry delay.
async function runAttempts(count: number): Promise<void> {
  for (let attempt = 1; attempt <= count; attempt += 1) {
    await app.tasks.drain();
    app.clock.advance(readTaskRetryDelaySeconds(attempt) * 1000);
  }
}

async function readRequest(id: string): Promise<unknown> {
  const [row] = await app.sql(`select status, status_detail, mail_tracking_id from requests where id = $1`, [id]);
  return row;
}

async function readMoney(accountID: string): Promise<unknown> {
  const [row] = await app.sql(`select (select available_cents from account_balances where account_id = $1 and mode = 'live') as available,
    (select count(*) from ledger_entries where account_id = $1 and kind = 'refund')::int as refunds,
    (select coalesce(sum(used), 0) from spend_counters where counter = 'letter' and account_id in ($1, '*'))::int as letter_slots`, [accountID]);
  return row;
}

describe('the send_letter task', () => {
  it('cancels a letter Lob rejects with lob_failure, refunding every line and giving its slot back', async () => {
    const { client, accountID } = await arrangeLive(7801);
    const posts = answerLetters([() => Response.json({ error: { message: 'address invalid' } }, { status: 422 })]);
    const id = await createMailed(client);
    expect(await readMoney(accountID)).toMatchObject({ refunds: 0, letter_slots: 2 });
    await app.tasks.drain();
    expect(posts()).toHaveLength(1);
    expect(await readRequest(id)).toEqual({ status: 'canceled', status_detail: 'lob_failure', mail_tracking_id: null });
    expect(await readMoney(accountID)).toEqual({ available: 10_000, refunds: 5, letter_slots: 0 });
  });

  it('retries a refused key, 429, 5xx and a timeout with one idempotency key, then keeps the one letter Lob accepted', async () => {
    const { client, accountID } = await arrangeLive(7802);
    const posts = answerLetters([
      () => Response.json({}, { status: 401 }), () => Response.json({}, { status: 500 }), () => Response.json({}, { status: 429 }),
      () => { throw new DOMException('timed out', 'TimeoutError'); },
      () => Response.json({ id: 'ltr_synthetic' }),
    ]);
    const id = await createMailed(client);
    await runAttempts(5);
    expect(app.operatorAlerts).toEqual(['ALERT_LOB_CREDENTIALS']);
    expect(posts().map((request) => request.headers.get('idempotency-key'))).toEqual([id, id, id, id, id]);
    // A live letter waits at printing for Lob's letter.mailed, its lines settled.
    expect(await readRequest(id)).toEqual({ status: 'awaiting_signer', status_detail: 'printing', mail_tracking_id: 'ltr_synthetic' });
    expect(await app.sql(`select line, state from request_charges where request_id = $1 and settles_on = 'lob_accepted' order by line`, [id]))
      .toEqual([{ line: 'outbound_letter', state: 'settled' }, { line: 'outbound_page', state: 'settled' }, { line: 'return_envelope', state: 'settled' }]);
    expect(await readMoney(accountID)).toMatchObject({ refunds: 0, letter_slots: 2 });
    // Delivered again (the ack was lost), the task posts nothing.
    await app.tasks.queue.sendBatch([{ body: { task: 'send_letter', taskID: crypto.randomUUID(), requestID: id } }]);
    await app.tasks.drain();
    expect(posts()).toHaveLength(5);
  });

  it('refuses a caller cancel while the letter may be at Lob unrecorded, and refunds only unsettled lines once it is recorded', async () => {
    const { client, accountID } = await arrangeLive(7806);
    // The first post times out after Lob may have accepted it.
    answerLetters([() => { throw new DOMException('timed out', 'TimeoutError'); }, () => Response.json({ id: 'ltr_after_timeout' })]);
    const id = await createMailed(client);
    const inFlight = await client.post(`/v1/signature_requests/${id}/cancel`, { json: {} });
    expect(inFlight.status).toBe(409);
    expect(inFlight.body).toMatchObject({ error: { code: 'request_not_cancelable' } });
    await runAttempts(1);
    const betweenRetries = await client.post(`/v1/signature_requests/${id}/cancel`, { json: {} });
    expect(betweenRetries.status).toBe(409);
    expect(await readRequest(id)).toEqual({ status: 'awaiting_signer', status_detail: 'printing', mail_tracking_id: null });
    await runAttempts(1);
    expect(await readRequest(id)).toMatchObject({ mail_tracking_id: 'ltr_after_timeout' });
    const recorded = await client.post(`/v1/signature_requests/${id}/cancel`, { json: {} });
    expect(recorded.body).toMatchObject({ status: 'canceled', status_detail: 'by_caller' });
    expect(await app.sql(`select line, state from request_charges where request_id = $1 and settles_on = 'lob_accepted' order by line`, [id]))
      .toEqual([{ line: 'outbound_letter', state: 'settled' }, { line: 'outbound_page', state: 'settled' }, { line: 'return_envelope', state: 'settled' }]);
    expect(await readMoney(accountID)).toMatchObject({ letter_slots: 2 });
  });

  it('dead-letters a letter whose outcome stays unknown without a refund, and a re-drive past 24 hours adopts the letter Lob has', async () => {
    const { client, accountID } = await arrangeLive(7803);
    const posts = answerLetters([() => Response.json({}, { status: 503 })]);
    const id = await createMailed(client);
    await runAttempts(11);
    expect(posts()).toHaveLength(11);
    expect(app.tasks.dead).toHaveLength(1);
    expect(app.operatorAlerts).toEqual(['ALERT_LETTER_DEAD_LETTER']);
    expect(await readRequest(id)).toEqual({ status: 'awaiting_signer', status_detail: 'printing', mail_tracking_id: null });
    expect(await readMoney(accountID)).toMatchObject({ refunds: 0, letter_slots: 2 });

    app.clock.advance(DAY);
    const query = new URLSearchParams({ 'metadata[request_id]': id });
    app.fetcher.handlers.set(`${LETTERS_URL}?${query.toString()}`, () => Response.json({ data: [{ id: 'ltr_adopted' }] }));
    await app.tasks.queue.sendBatch(app.tasks.dead.map((body) => ({ body })));
    await app.tasks.drain();
    expect(posts()).toHaveLength(11);
    expect(await readRequest(id)).toEqual({ status: 'awaiting_signer', status_detail: 'printing', mail_tracking_id: 'ltr_adopted' });
  });

  it('leaves a dead-lettered letter past its expiry unexpired and unrefunded until the re-drive records it, then expires it', async () => {
    const { client, accountID } = await arrangeLive(7807);
    answerLetters([() => Response.json({}, { status: 503 })]);
    const id = await createMailed(client);
    await runAttempts(11);
    expect(app.tasks.dead).toHaveLength(1);
    app.clock.advance(61 * DAY);
    await app.deadlinePass.run();
    expect(await readRequest(id)).toEqual({ status: 'awaiting_signer', status_detail: 'printing', mail_tracking_id: null });
    expect(await readMoney(accountID)).toMatchObject({ refunds: 0 });

    const query = new URLSearchParams({ 'metadata[request_id]': id });
    app.fetcher.handlers.set(`${LETTERS_URL}?${query.toString()}`, () => Response.json({ data: [{ id: 'ltr_late' }] }));
    await app.tasks.queue.sendBatch(app.tasks.dead.map((body) => ({ body })));
    await app.tasks.drain();
    expect(await readRequest(id)).toEqual({ status: 'awaiting_signer', status_detail: 'printing', mail_tracking_id: 'ltr_late' });
    app.clock.advance(HOUR);
    await app.deadlinePass.run();
    expect(await readRequest(id)).toEqual({ status: 'expired', status_detail: null, mail_tracking_id: 'ltr_late' });
  });

  it('sends a test letter whose queue send failed after commit once the sweep finds it, moving it to in_mail', async () => {
    const context = startScenario(app, 7804);
    await seedPriceList(context);
    const client = createTestClient(app, (await seedAccount(context)).testKey.raw);
    app.tasks.queue.failNext(1);
    const id = await createMailed(client);
    await app.tasks.drain();
    expect(await readRequest(id)).toMatchObject({ status_detail: 'printing' });
    app.clock.advance(MINUTE);
    await sweepTasks(app.tasks.deps);
    await app.tasks.drain();
    expect(await readRequest(id)).toMatchObject({ status: 'awaiting_signer', status_detail: 'in_mail', mail_tracking_id: expect.stringMatching(/^trk_test_/u) });
  });
  it('sends no query while no task or event was written in the last 15 minutes, so Neon can suspend', async () => {
    expect(await sweepTasks(app.tasks.deps)).toBeNull();
    expect(app.tasks.queries.count).toBe(0);

    const context = startScenario(app, 7805);
    await seedPriceList(context);
    const client = createTestClient(app, (await seedAccount(context)).testKey.raw);
    app.tasks.queue.failNext(1);
    const id = await createMailed(client);
    app.clock.advance(MINUTE);
    expect(await sweepTasks(app.tasks.deps)).toBe(1);
    await app.tasks.drain();
    expect(await readRequest(id)).toMatchObject({ status_detail: 'in_mail' });

    app.clock.advance(16 * MINUTE);
    app.tasks.queries.count = 0;
    expect(await sweepTasks(app.tasks.deps)).toBeNull();
    expect(app.tasks.queries.count).toBe(0);
  });
});
