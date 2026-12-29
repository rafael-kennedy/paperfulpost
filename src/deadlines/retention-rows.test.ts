// Breakage alarms for the row retention classes of the deadlines pass: a
// fixed-window row whose marker wakes before it is due (or never), a
// 7-year row that depends on a writer remembering a marker, pfp_purge
// deleting custody, audit or ledger rows before their 7 years, retention
// clocks (a release address, an extended hold) that never wake, and a
// closed account kept forever.
import { describe, expect, it } from 'vitest';
import { DAY, HOUR } from '@/clock/clock-contract';
import { generateCustodyEntry } from '@/custody/generate-custody-entry';
import { putDeadlineMarker } from '@/deadlines/deadlines-contract';
import { generateClosedIntake, generateIntakePage } from '@/intake/generate-intake';
import { generateIntakeReview } from '@/intake/generate-intake-review';
import { intakePagesTable, intakeReviewsTable, intakesTable } from '@/intake/intake-schema';
import { generateDestroyedOriginal, generateOriginal, generateReleasedOriginal } from '@/originals/generate-original';
import { originalsTable } from '@/originals/originals-schema';
import { insertGeneratedRow } from '@/seed/insert-generated-row';
import { seedAccount, seedPriceList, seedRequest } from '@/seed/scenarios/scenario-builders';
import { generateStaff } from '@/staff/generate-staff';
import { staffTable } from '@/staff/staff-schema';
import { startScenario } from '@/test-utils/scenario';
import { useTestApp } from '@/test-utils/setup-app';
import { createTestClient } from '@/test-utils/test-client';
import { createRequestThroughAPI } from '@/test-utils/webhook-fixtures';

const app = useTestApp();

function markers(): string[] {
  return [...app.deadlines.values.keys()].sort();
}

async function passAt(at: Date | number): Promise<void> {
  app.clock.set(new Date(at));
  await app.deadlinePass.run();
}

// Some other deadline wakes a pass, which renews every class's marker.
async function passForAnotherClass(): Promise<void> {
  app.deadlines.values.clear();
  app.deadlines.values.set('due:2026-01-05T16', 'other');
  await passAt(new Date('2026-01-05T17:00:00Z'));
}

async function count(text: string, params: unknown[]): Promise<number> {
  const [row] = await app.sql<{ n: number }>(`select count(*)::int as n from ${text}`, params);
  return row?.n ?? Number.NaN;
}

describe('row retention', () => {
  it('puts due:(D+8)T00 for a request log written at 15:00 on day D, and deletes it at that hour', async () => {
    const context = startScenario(app, 9201);
    const account = await seedAccount(context);
    expect((await createTestClient(app, account.testKey.raw).get('/v1/signature_requests')).status).toBe(200);
    expect(markers()).toEqual(['due:2026-01-13T00']);
    expect(await count('request_logs', [])).toBe(1);
    expect(await app.deadlinePass.run()).toBeNull();
    await passAt(new Date('2026-01-13T00:00:30Z'));
    expect(await count('request_logs', [])).toBe(0);
  });

  it('renews the audit class\'s marker at a row\'s 7-year due time from any pass, purges it then, and never sooner as pfp_purge', async () => {
    const context = startScenario(app, 9202);
    const account = await seedAccount(context);
    await app.sql(`select ledger_append($1, 'test', 'adjustment', 100, null, null, null, 'goodwill')`, [account.accountID]);
    await app.sql(`insert into audit_events (actor_kind, action, subject_type, subject_id, at) values ('system', 'AUDIT_ACCOUNT_SETTING_CHANGED', 'account', $1, $2)`,
      [account.accountID, app.clock.now()]);
    for (const table of ['audit_events', 'ledger_entries', 'custody_events']) {
      expect(await app.callAs({ role: 'pfp_purge', text: `delete from ${table} returning 1`, commit: true })).toEqual({ code: null, rows: [] });
    }
    await passForAnotherClass();
    expect(markers()).toContain('due:2033-01-06T00');
    expect(await count('audit_events where subject_id = $1', [account.accountID])).toBeGreaterThan(0);
    await passAt(new Date('2033-01-06T00:10:00Z'));
    expect(await count('audit_events where subject_id = $1', [account.accountID])).toBe(0);
  });

  it('deletes a mailed release\'s address 90 days on, and logs an extended hold\'s end at its new hold_until, with no marker from either writer', async () => {
    const context = startScenario(app, 9203);
    await seedPriceList(context);
    const account = await seedAccount(context);
    const staff = generateStaff({}, context.rng);
    await insertGeneratedRow(app.sql, staffTable, staff);
    const now = app.clock.now().getTime();
    const released = await seedRequest(context, account, { status: 'completed' });
    const held = await seedRequest(context, account, { status: 'completed' });
    await insertGeneratedRow(app.sql, originalsTable, generateReleasedOriginal({
      requestID: released.requestID, accountID: account.accountID, filedBy: staff.id, releasedAt: new Date(now), releaseAddressDeleteDue: new Date(now + 90 * DAY),
    }, context.rng));
    await insertGeneratedRow(app.sql, originalsTable, generateOriginal({
      requestID: held.requestID, accountID: account.accountID, filedBy: staff.id, filedAt: new Date(now), holdUntil: new Date(now + 40 * DAY),
    }, context.rng));
    await passForAnotherClass();

    await app.sql('update originals set hold_until = $2 where request_id = $1', [held.requestID, new Date(now + 70 * DAY)]);
    const holdExpired = async (): Promise<number> => count(`custody_events where request_id = $1 and type = 'original.hold_expired'`, [held.requestID]);
    await passAt(now + 40 * DAY + HOUR);
    expect(await holdExpired()).toBe(0);
    await passAt(now + 70 * DAY + HOUR);
    expect(await holdExpired()).toBe(1);
    expect(await app.sql('select actor from custody_events where request_id = $1 and type = $2', [held.requestID, 'original.hold_expired']))
      .toEqual([{ actor: 'system:deadlines' }]);

    expect(await count('originals where request_id = $1 and release_address_sealed is not null', [released.requestID])).toBe(1);
    await passAt(now + 90 * DAY + HOUR);
    expect(await count('originals where request_id = $1 and release_address_sealed is not null', [released.requestID])).toBe(0);
  });

  it('keeps a request, its original and its chain past 7 years while a maximal hold is unshredded, then 7 years from the shred', async () => {
    const context = startScenario(app, 9205);
    await seedPriceList(context);
    const account = await seedAccount(context);
    const staff = generateStaff({}, context.rng);
    await insertGeneratedRow(app.sql, staffTable, staff);
    const now = app.clock.now().getTime();
    const held = await seedRequest(context, account, { status: 'completed' });
    await app.sql(`update requests set received_at = $2, closed_at = $2 where id = $1`, [held.requestID, new Date(now)]);
    await insertGeneratedRow(app.sql, originalsTable, generateOriginal({
      requestID: held.requestID, accountID: account.accountID, filedBy: staff.id, filedAt: new Date(now), holdUntil: new Date(now + 2555 * DAY),
    }, context.rng));
    const entry = generateCustodyEntry({}, context.rng);
    expect((await app.callAs({
      role: 'pfp_app', apiKeyHMAC: account.testKey.hmac, commit: true,
      text: 'select custody_append($1, $2, $3::jsonb)', params: [held.requestID, entry.type, JSON.stringify(entry.body)],
    })).code).toBeNull();
    const kept = async (): Promise<boolean[]> => [
      await count('requests where id = $1', [held.requestID]) > 0,
      await count('originals where request_id = $1', [held.requestID]) > 0,
      await count('custody_events where request_id = $1', [held.requestID]) > 0,
    ];
    expect(await kept()).toEqual([true, true, true]);
    await passForAnotherClass();
    // closed_at + 7 years is a day or two after hold_until; nobody has shredded.
    await passAt(now + 2560 * DAY);
    expect(await kept()).toEqual([true, true, true]);

    const shredAt = now + 2600 * DAY;
    await app.sql(`delete from originals where request_id = $1`, [held.requestID]);
    await insertGeneratedRow(app.sql, originalsTable, generateDestroyedOriginal({
      requestID: held.requestID, accountID: account.accountID, filedBy: staff.id, filedAt: new Date(now), destroyedAt: new Date(shredAt),
    }, context.rng));
    await passAt(shredAt + 7 * 365 * DAY);
    expect(await kept()).toEqual([true, true, true]);
    await passAt(shredAt + 7 * 366 * DAY + HOUR);
    expect(await kept()).toEqual([false, false, false]);
  });

  it('deletes a request closed 7 years ago with its child rows and chain, the ledger entries and the closed account row', async () => {
    const context = startScenario(app, 9204);
    await seedPriceList(context);
    const account = await seedAccount(context);
    await app.sql(`update accounts set features = array['traceability'] where id = $1`, [account.accountID]);
    const client = createTestClient(app, account.testKey.raw);
    const id = await createRequestThroughAPI(client);
    expect((await client.post(`/v1/test_helpers/signature_requests/${id}/advance`, { json: { status: 'completed' } })).status).toBe(200);
    // A return staff reviewed.
    const staff = generateStaff({}, context.rng);
    await insertGeneratedRow(app.sql, staffTable, staff);
    const intake = generateClosedIntake({}, context.rng);
    await insertGeneratedRow(app.sql, intakesTable, intake);
    await insertGeneratedRow(app.sql, intakePagesTable, generateIntakePage({ intakeID: intake.id, requestID: id }, context.rng));
    await insertGeneratedRow(app.sql, intakeReviewsTable, generateIntakeReview({ intakeID: intake.id, requestID: id, reviewedBy: staff.id }, context.rng));
    const closed = app.clock.now();
    await app.sql(`update accounts set close_state = 'closed', closing_at = $2, closed_at = $2 where id = $1`, [account.accountID, closed]);
    await putDeadlineMarker(app.deadlines, { dueAt: closed, granularity: 'hour' }, closed);
    await passAt(closed.getTime() + HOUR);
    expect(await count('requests where id = $1 and data_deleted_at is not null', [id])).toBe(1);
    for (const table of ['receipts', 'signature_fields', 'custody_events']) expect(await count(`${table} where request_id = $1`, [id])).toBeGreaterThan(0);
    expect(await count('ledger_entries where account_id = $1', [account.accountID])).toBeGreaterThan(0);

    // The pass after the close renewed the 7-year classes' markers.
    await passAt(new Date(closed.getTime() + 7 * 366 * DAY));
    for (const table of ['receipts', 'signature_fields', 'custody_events', 'page_codes', 'events', 'intake_pages', 'intake_reviews']) expect(await count(`${table} where request_id = $1`, [id])).toBe(0);
    expect(await count('requests where id = $1', [id])).toBe(0);
    expect(await count('ledger_entries where account_id = $1', [account.accountID])).toBe(0);
    expect(await count('accounts where id = $1', [account.accountID])).toBe(0);
  });
});
