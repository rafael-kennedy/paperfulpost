// Breakage alarms for the deadlines Worker's hourly pass: an idle hour that
// wakes the database, a deadline written without its marker, a marker
// deleted before its rows were handled or before a pass could see its
// commit, a class whose next deadline never wakes, and expiry that skips
// the refunds of an unreturned request, its event or its custody entry.
import { describe, expect, it } from 'vitest';
import { HOUR } from '@/clock/clock-contract';
import { putDeadlineMarker } from '@/deadlines/deadlines-contract';
import { runDeadlinePass } from '@/deadlines/run-deadline-pass';
import { createAppError } from '@/errors/app-error';
import { seedAccount, seedPriceList } from '@/seed/scenarios/scenario-builders';
import { makePlainPDF, pdfBlob } from '@/test-utils/make-documents';
import { startScenario } from '@/test-utils/scenario';
import { useTestApp } from '@/test-utils/setup-app';
import { createTestClient, type TestClient } from '@/test-utils/test-client';
import { createRequestThroughAPI } from '@/test-utils/webhook-fixtures';

const app = useTestApp();

// The test clock starts at 2026-01-05T15:00Z; a 7-day request expires at
// 2026-01-12T15:00Z.
const EXPIRY_HOUR = 'due:2026-01-12T15';

async function arrange(seed: number): Promise<TestClient> {
  const context = startScenario(app, seed);
  await seedPriceList(context);
  const account = await seedAccount(context);
  return createTestClient(app, account.testKey.raw);
}

async function createExpiring(client: TestClient): Promise<string> {
  return createRequestThroughAPI(client, { fields: { expires_in_days: '7' } });
}

// The markers of the week the expiry falls in: every pass also renews the
// retention classes' markers (events, request logs, the 7-year rows),
// which name later days.
function markers(): string[] {
  return [...app.deadlines.values.keys()].filter((key) => key < 'due:2026-01-13').sort();
}

function expiryRun(report: Awaited<ReturnType<typeof runDeadlinePass>>) {
  return report?.classes.filter((run) => run.deadlineClass === 'request_expiry');
}

async function readStatus(id: string): Promise<string | undefined> {
  return (await app.sql<{ status: string }>('select status from requests where id = $1', [id]))[0]?.status;
}

describe('deadlines pass', () => {
  it('opens no database connection while no marker is due', async () => {
    const client = await arrange(8101);
    await createExpiring(client);
    expect(markers()).toEqual([EXPIRY_HOUR]);
    expect(await app.deadlinePass.run()).toBeNull();
    app.clock.set(new Date('2026-01-12T14:59:00Z'));
    expect(await app.deadlinePass.run()).toBeNull();
    expect(app.deadlinePass.opens.count).toBe(0);
  });

  it('does not commit a create whose marker put fails, and leaves one marker for many creates due in one hour', async () => {
    const client = await arrange(8102);
    app.deadlines.failWrites = true;
    const form = new FormData();
    form.set('file', pdfBlob(makePlainPDF(1)));
    form.set('signer[name]', 'Test Signer');
    const refused = await client.post('/v1/signature_requests', { form });
    expect(refused.status).toBe(500);
    expect(await app.sql('select count(*)::int as n from requests')).toEqual([{ n: 0 }]);
    app.deadlines.failWrites = false;
    await Promise.all(Array.from({ length: 20 }, async () => createExpiring(client)));
    expect(await app.sql('select count(*)::int as n from requests')).toEqual([{ n: 20 }]);
    expect(markers()).toEqual([EXPIRY_HOUR]);
  });

  it('expires a due request with its refunds, event and custody entry, and deletes its marker only once its hour has passed', async () => {
    const client = await arrange(8103);
    const id = await createExpiring(client);
    app.clock.set(new Date('2026-01-12T15:00:30Z'));
    const report = await app.deadlinePass.run();
    expect(expiryRun(report)).toEqual([{ deadlineClass: 'request_expiry', processed: 1, failed: 0, bounded: false }]);
    expect(await readStatus(id)).toBe('expired');
    // Expiry keeps the creation fee and refunds every other line.
    const lines = await app.sql<{ settles_on: string; state: string }>('select settles_on, state from request_charges where request_id = $1 order by line', [id]);
    expect(lines.filter((line) => line.state === 'refundable')).toEqual([]);
    expect(lines.filter((line) => line.settles_on === 'caller_end').map((line) => line.state)).toEqual(['settled']);
    expect(await app.sql('select type from events where request_id = $1 order by created_at', [id]))
      .toEqual([{ type: 'signature_request.created' }, { type: 'signature_request.expired' }]);
    expect(await app.sql(`select actor, body->>'source' as source from custody_events where request_id = $1 and type = 'status.changed'`, [id]))
      .toEqual([{ actor: 'system:deadlines', source: 'deadline' }]);
    expect(app.webhooks.queue.pending.length).toBeGreaterThan(0);
    // A writer that committed during this hour may have put this hour's
    // marker after the pass listed its rows, so it stays one more pass.
    expect(markers()).toEqual([EXPIRY_HOUR]);
    app.clock.set(new Date('2026-01-12T16:00:10Z'));
    expect(expiryRun(await app.deadlinePass.run())).toEqual([{ deadlineClass: 'request_expiry', processed: 0, failed: 0, bounded: false }]);
    expect(markers()).toEqual([]);
    app.clock.advance(HOUR);
    const opens = app.deadlinePass.opens.count;
    expect(await app.deadlinePass.run()).toBeNull();
    expect(app.deadlinePass.opens.count).toBe(opens);
  });

  it('keeps every marker when the pass fails, and retries a request that failed in the next hour', async () => {
    const client = await arrange(8104);
    const id = await createExpiring(client);
    app.clock.set(new Date('2026-01-12T16:05:00Z'));
    const failing = {
      ...app.deadlinePass.deps,
      openDatabase: () => {
        throw createAppError('ERR_INTERNAL');
      },
    };
    await expect(runDeadlinePass(failing)).rejects.toMatchObject({ code: 'ERR_INTERNAL' });
    expect(markers()).toEqual([EXPIRY_HOUR]);
    // The vault is down for the request's event: it stays due, and the
    // class names the next hour.
    app.setVaultInterceptor(async () => {
      throw createAppError('ERR_INTERNAL');
    });
    expect(expiryRun(await app.deadlinePass.run())).toEqual([{ deadlineClass: 'request_expiry', processed: 1, failed: 1, bounded: false }]);
    expect(await readStatus(id)).toBe('awaiting_signer');
    expect(markers()).toEqual(['due:2026-01-12T17']);
    expect(app.operatorAlerts).toContain('ALERT_DEADLINES_PASS_FAILED');
    app.setVaultInterceptor(null);
    app.clock.set(new Date('2026-01-12T17:00:00Z'));
    await app.deadlinePass.run();
    expect(await readStatus(id)).toBe('expired');
  });

  it('puts a class\'s next marker from its earliest deadline on any pass, so a row with no marker still wakes', async () => {
    const client = await arrange(8105);
    const id = await createExpiring(client);
    app.deadlines.values.clear();
    // Some other deadline wakes a pass.
    app.deadlines.values.set('due:2026-01-05T16', 'other');
    app.clock.set(new Date('2026-01-05T17:00:00Z'));
    await app.deadlinePass.run();
    expect(markers()).toEqual([EXPIRY_HOUR]);
    app.clock.set(new Date('2026-01-12T15:00:00Z'));
    await app.deadlinePass.run();
    expect(await readStatus(id)).toBe('expired');
  });

  it('names the next hour for a deadline due now, so a pass that started before its commit cannot delete it', async () => {
    const client = await arrange(8106);
    const id = await createExpiring(client);
    app.deadlines.values.clear();
    app.deadlines.values.set('due:2026-01-05T15', 'earlier');
    app.clock.set(new Date('2026-01-05T15:59:59Z'));
    // A writer puts its marker for a deadline due now; the pass runs before
    // its transaction commits.
    await putDeadlineMarker(app.deadlines, { dueAt: app.clock.now(), granularity: 'hour' }, app.clock.now());
    await app.deadlinePass.run();
    expect(markers()).toContain('due:2026-01-05T16');
    await app.sql('update requests set expires_at = $2 where id = $1', [id, app.clock.now()]);
    app.clock.set(new Date('2026-01-05T16:00:00Z'));
    await app.deadlinePass.run();
    expect(await readStatus(id)).toBe('expired');
  });

  it('lets pfp_deadlines see no request until deadline_request_bind binds it, and bind only one that is due', async () => {
    const client = await arrange(8107);
    const id = await createExpiring(client);
    expect(await app.callAs({ role: 'pfp_deadlines', text: 'select id from requests' })).toEqual({ code: null, rows: [] });
    expect(await app.callAs({ role: 'pfp_deadlines', text: 'select deadline_request_bind($1) as bound', params: [id] })).toEqual({ code: null, rows: [{ bound: false }] });
    app.clock.set(new Date('2026-01-12T15:00:00Z'));
    expect(await app.callAs({ role: 'pfp_deadlines', text: 'select deadline_request_bind($1) as bound, (select count(*)::int from requests) as visible', params: [id] }))
      .toEqual({ code: null, rows: [{ bound: true, visible: 1 }] });
  });
});
