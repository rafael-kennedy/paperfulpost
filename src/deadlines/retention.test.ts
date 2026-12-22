// Breakage alarms for request and intake retention in the deadlines pass:
// signer data, PDFs, scans or envelope images kept past their clocks,
// whole-envelope copies outliving their pages, a legal hold ignored,
// custody or receipts lost with the data, a closed or frozen account's
// paper and data kept forever, and delete_data under legal hold.
import { describe, expect, it } from 'vitest';
import { accountFreezesTable } from '@/accounts/accounts-schema';
import { generateLostDisputeFreeze, generateStaffSuspensionFreeze } from '@/accounts/generate-account-freeze';
import { AUDIT_ACCOUNT_DATA_DELETED } from '@/audit/audit-shared';
import { accountUsersTable } from '@/auth/auth-schema';
import { generateAccountUser } from '@/auth/generate-account-user';
import { DAY, HOUR } from '@/clock/clock-contract';
import { putDeadlineMarker } from '@/deadlines/deadlines-contract';
import { makePlainPDF } from '@/test-utils/make-documents';
import { createRng } from '@/seed/create-rng';
import { insertGeneratedRow } from '@/seed/insert-generated-row';
import { seedAccount, seedPriceList } from '@/seed/scenarios/scenario-builders';
import { createIntakeFixtures, cropsFor, STAFF, type Stamped } from '@/test-utils/create-intake-fixtures';
import { startScenario } from '@/test-utils/scenario';
import { useTestApp } from '@/test-utils/setup-app';
import { createTestClient, errorCode } from '@/test-utils/test-client';
import { createRequestThroughAPI } from '@/test-utils/webhook-fixtures';

const app = useTestApp();
const { arrange, createStamped, callStaff, open, scan, checkAll, intakeObjects } = createIntakeFixtures(app);

const HOLD = { 'original[disposition]': 'hold', 'original[hold_days]': '400' };

type Parts = { signer: boolean; documentsDeleted: boolean; scansDeleted: boolean; dataDeleted: boolean; stamped: string | null };

async function readParts(id: string): Promise<Parts> {
  const [row] = await app.sql<Parts>(`select signer_name_sealed is not null as signer, documents_deleted_at is not null as "documentsDeleted",
    scans_deleted_at is not null as "scansDeleted", data_deleted_at is not null as "dataDeleted", stamped_object_key as stamped from requests where id = $1`, [id]);
  if (row === undefined) throw new TypeError(`no request ${id}`);
  return row;
}

async function readScans(id: string): Promise<{ object_key: string | null; deleted: boolean }[]> {
  return app.sql(`select f.object_key, f.deleted_at is not null as deleted from files f
    where f.id in (select p.derived_scan_file_id from intake_pages p where p.request_id = $1) or f.id = (select result_scan_file_id from requests where id = $1)`, [id]);
}

async function custodyTypes(id: string): Promise<string[]> {
  return (await app.sql<{ type: string }>('select type from custody_events where request_id = $1 order by seq', [id])).map((row) => row.type);
}

async function endedAt(id: string): Promise<number> {
  const [row] = await app.sql<{ at: Date }>('select coalesce(completed_at, canceled_at) as at from requests where id = $1', [id]);
  return row?.at.getTime() ?? Number.NaN;
}

async function passAt(at: number): Promise<void> {
  app.clock.set(new Date(at));
  await app.deadlinePass.run();
}

async function claimAndCheck(intake: string, stamped: Stamped): Promise<void> {
  await callStaff(STAFF.verifier, `/intakes/${intake}/claim`, {});
  await checkAll(intake, stamped.id);
}

async function recordSigned(intake: string, stamped: Stamped): Promise<void> {
  const answered = await callStaff(STAFF.verifier, `/intakes/${intake}/outcome`, { request_id: stamped.id, outcome: 'signed' });
  expect(answered.status, JSON.stringify(answered.body)).toBe(200);
}

// Scanned, checked, signed and filed in its sleeve for a hold.
async function completeAndFile(stamped: Stamped, sleeve: string): Promise<void> {
  const { intake } = await scan([stamped]);
  await claimAndCheck(intake, stamped);
  await recordSigned(intake, stamped);
  await callStaff(STAFF.verifier, `/intakes/${intake}/submit`, {});
  await callStaff(STAFF.custodian, `/intakes/${intake}/claim`, {});
  expect((await callStaff(STAFF.custodian, `/intakes/${intake}/file`, { request_id: stamped.id, sleeve })).status).toBe(200);
}

async function shredReasons(): Promise<Record<string, string>> {
  const listed = (await callStaff(STAFF.custodian, '/originals/shred_list')).body['data'] as { request_id: string | null; reason: string }[];
  const reasons: Record<string, string> = {};
  for (const row of listed) if (row.request_id !== null) reasons[row.request_id] = row.reason;
  return reasons;
}

describe('request retention', () => {
  it('deletes the signer fields and PDFs 90 days after the outcome and the scans at scan_retention_days, keeping the custody chain', async () => {
    const { live } = await arrange(9101);
    const stamped = await createStamped(live, 1, { form: { scan_retention_days: '120' } });
    const { intake } = await scan([stamped]);
    await claimAndCheck(intake, stamped);
    await recordSigned(intake, stamped);
    const ended = await endedAt(stamped.id);
    const stampedKey = (await readParts(stamped.id)).stamped ?? '';
    expect(app.blobs.objects.has(stampedKey)).toBe(true);

    await passAt(ended + 89 * DAY);
    expect(await readParts(stamped.id)).toMatchObject({ signer: true, documentsDeleted: false });
    await passAt(ended + 90 * DAY + HOUR);
    expect(await readParts(stamped.id)).toEqual({ signer: false, documentsDeleted: true, scansDeleted: false, dataDeleted: false, stamped: null });
    expect(app.blobs.objects.has(stampedKey)).toBe(false);
    const [scanFile] = await readScans(stamped.id);
    expect(scanFile?.deleted).toBe(false);
    expect(app.blobs.objects.has(scanFile?.object_key ?? '')).toBe(true);

    // No writer put a marker for the scans: the class renewed its own.
    await passAt(ended + 120 * DAY + HOUR);
    expect(await readParts(stamped.id)).toMatchObject({ scansDeleted: true, dataDeleted: false });
    expect(await readScans(stamped.id)).toEqual([{ object_key: null, deleted: true }]);
    expect(app.blobs.objects.has(scanFile?.object_key ?? '')).toBe(false);
    expect((await custodyTypes(stamped.id)).slice(-2)).toEqual(['request.documents_deleted', 'request.scans_deleted']);
  });

  it('deletes test-mode data at 30 days with an addendum to the receipt, and skips a request under legal hold', async () => {
    const context = startScenario(app, 9102);
    await seedPriceList(context);
    const account = await seedAccount(context);
    await app.sql(`update accounts set features = array['traceability'] where id = $1`, [account.accountID]);
    const client = createTestClient(app, account.testKey.raw);
    const kept = await createRequestThroughAPI(client);
    const held = await createRequestThroughAPI(client);
    for (const id of [kept, held]) {
      expect((await client.post(`/v1/test_helpers/signature_requests/${id}/advance`, { json: { status: 'completed' } })).status).toBe(200);
    }
    await app.sql('update requests set legal_hold = true where id = $1', [held]);
    const heldBefore = await readParts(held);
    expect(heldBefore).toMatchObject({ signer: true, documentsDeleted: false });
    expect(await app.sql('select count(*)::int as n from receipts where request_id = $1', [kept])).toEqual([{ n: 1 }]);

    await passAt((await endedAt(kept)) + 30 * DAY + HOUR);
    expect(await readParts(kept)).toEqual({ signer: false, documentsDeleted: true, scansDeleted: true, dataDeleted: false, stamped: null });
    expect((await readScans(kept)).every((file) => file.deleted && file.object_key === null)).toBe(true);
    expect(await app.sql('select count(*)::int as receipts, (select count(*)::int from receipt_addenda where request_id = $1) as addenda from receipts where request_id = $1', [kept]))
      .toEqual([{ receipts: 1, addenda: 1 }]);
    expect(await readParts(held)).toEqual(heldBefore);
    expect(errorCode(await client.post(`/v1/signature_requests/${held}/delete_data`))).toBe('legal_hold');
  });
});

describe('intake retention', () => {
  it('keeps an envelope image shared by two requests until 90 days after the later outcome', async () => {
    const { live } = await arrange(9103);
    const first = await createStamped(live, 1);
    const second = await createStamped(live, 1);
    const { intake } = await scan([first, second]);
    await claimAndCheck(intake, first);
    await recordSigned(intake, first);
    app.clock.advance(10 * DAY);
    await checkAll(intake, second.id);
    await recordSigned(intake, second);
    const [envelope] = await app.sql<{ key: string }>('select envelope_object_key as key from intakes where id = $1', [intake]);
    const envelopeKey = envelope?.key ?? '';
    expect(app.blobs.objects.has(envelopeKey)).toBe(true);

    await passAt((await endedAt(first.id)) + 90 * DAY + HOUR);
    expect((await readParts(first.id)).documentsDeleted).toBe(true);
    expect(app.blobs.objects.has(envelopeKey)).toBe(true);
    await passAt((await endedAt(second.id)) + 90 * DAY + HOUR);
    expect(app.blobs.objects.has(envelopeKey)).toBe(false);
    expect(await app.sql('select envelope_object_key, return_address_sealed from intakes where id = $1', [intake]))
      .toEqual([{ envelope_object_key: null, return_address_sealed: null }]);
  });

  it('deletes an unmatched envelope\'s upload, image and key 90 days after it arrived', async () => {
    await arrange(9104);
    const intake = await open([makePlainPDF(1)]);
    expect((await callStaff(STAFF.receiver, `/intakes/${intake}/finish`, {})).body).toMatchObject({ outcome: 'unmatched' });
    const arrived = app.clock.now().getTime();
    expect(intakeObjects(intake).length).toBeGreaterThan(1);
    await passAt(arrived + 89 * DAY);
    expect(intakeObjects(intake).length).toBeGreaterThan(1);
    await passAt(arrived + 90 * DAY + HOUR);
    expect(intakeObjects(intake)).toEqual([]);
    expect(await app.sql('select sources, envelope_object_key, data_key_wrapped from intakes where id = $1', [intake]))
      .toEqual([{ sources: [], envelope_object_key: null, data_key_wrapped: null }]);
  });
  it('deletes a return address 90 days after the outcome even when the request keeps its envelope image with the scans', async () => {
    const { live } = await arrange(9107);
    const kept = await createStamped(live, 1, { form: { keep_envelope_image: 'true', scan_retention_days: '400' } });
    const { intake } = await scan([kept]);
    await claimAndCheck(intake, kept);
    await recordSigned(intake, kept);
    const ended = await endedAt(kept.id);
    await passAt(ended + 90 * DAY + HOUR);
    expect(await app.sql('select envelope_object_key is not null as image, return_address_sealed is not null as address from intakes where id = $1', [intake]))
      .toEqual([{ image: true, address: false }]);
    await passAt(ended + 400 * DAY + HOUR);
    expect(await app.sql('select envelope_object_key is not null as image from intakes where id = $1', [intake])).toEqual([{ image: false }]);
  });

  it('takes an intake whose scan was never finished off the work list 90 days after it arrived, deleting its upload, image and key', async () => {
    const { live } = await arrange(9108);
    const stamped = await createStamped(live);
    const intake = await open([stamped.pdf]);
    const matched = await callStaff(STAFF.receiver, `/intakes/${intake}/match`, { crops: await cropsFor(stamped, 0) });
    expect(matched.status, JSON.stringify(matched.body)).toBe(200);
    const arrived = app.clock.now().getTime();
    await passAt(arrived + 89 * DAY);
    expect(intakeObjects(intake).length).toBeGreaterThan(1);
    await passAt(arrived + 90 * DAY + HOUR);
    expect(intakeObjects(intake)).toEqual([]);
    expect(await app.sql('select state, assigned_to, sources, envelope_object_key, return_address_sealed, data_key_wrapped from intakes where id = $1', [intake]))
      .toEqual([{ state: 'unmatched', assigned_to: null, sources: [], envelope_object_key: null, return_address_sealed: null, data_key_wrapped: null }]);
    expect((await callStaff(STAFF.everyone, '/intakes')).body).toEqual({ data: [] });
    const types = await custodyTypes(stamped.id);
    expect(types).toContain('intake.page_matched');
    expect(types.at(-1)).toBe('intake.match_dropped');
  });
});

describe('closed and frozen accounts', () => {
  it('deletes a closed account\'s request data at the next pass, a request in flight after its outcome, and its users and profile 30 days on', async () => {
    const { live, account } = await arrange(9105);
    const filed = await createStamped(live, 1, { form: HOLD });
    await completeAndFile(filed, 'C-001');
    const inFlight = await createStamped(live, 1);
    const { intake } = await scan([inFlight]);
    await claimAndCheck(intake, inFlight);
    await insertGeneratedRow(app.sql, accountUsersTable, generateAccountUser({ accountID: account.accountID }, createRng(9105)));
    await app.sql(`update accounts set website = 'https://example.com', use_case = 'Contracts', support_contact = 'mailto:help@example.com' where id = $1`, [account.accountID]);
    // Account close is built elsewhere; this stands in for it: closed_at and its markers.
    const closed = app.clock.now();
    await app.sql(`update accounts set close_state = 'closed', closing_at = $2, closed_at = $2 where id = $1`, [account.accountID, closed]);
    await putDeadlineMarker(app.deadlines, { dueAt: closed, granularity: 'hour' }, closed);
    await putDeadlineMarker(app.deadlines, { dueAt: new Date(closed.getTime() + 30 * DAY), granularity: 'hour' }, closed);
    const ledger = await app.sql('select count(*)::int as n from ledger_entries where account_id = $1', [account.accountID]);

    await passAt(closed.getTime() + HOUR);
    expect(await readParts(filed.id)).toMatchObject({ signer: false, dataDeleted: true });
    expect((await shredReasons())[filed.id]).toBe('delete_data');
    expect(await app.sql(`select body->>'reason' as reason from custody_events where request_id = $1 and type = 'request.data_deleted'`, [filed.id]))
      .toEqual([{ reason: 'account_closed' }]);
    expect(await readParts(inFlight.id)).toMatchObject({ signer: true, dataDeleted: false });
    expect(await app.sql('select count(*)::int as n from ledger_entries where account_id = $1', [account.accountID])).toEqual(ledger);

    await recordSigned(intake, inFlight);
    await passAt(app.clock.now().getTime() + HOUR);
    expect(await readParts(inFlight.id)).toMatchObject({ signer: false, dataDeleted: true });

    expect(await app.sql('select count(*)::int as n from account_users where account_id = $1', [account.accountID])).toEqual([{ n: 1 }]);
    await passAt(closed.getTime() + 30 * DAY + HOUR);
    expect(await app.sql('select count(*)::int as n from account_users where account_id = $1', [account.accountID])).toEqual([{ n: 0 }]);
    expect((await app.sql<{ name: string; website: string | null; use_case: string | null; support_contact: string | null }>(
      'select name, website, use_case, support_contact from accounts where id = $1', [account.accountID]))[0]).toMatchObject({ website: null, use_case: null, support_contact: null });
    expect(await app.sql('select count(*)::int as n from audit_events where action = $1 and subject_id = $2', [AUDIT_ACCOUNT_DATA_DELETED, account.accountID])).toEqual([{ n: 1 }]);
  });

  it('cancels a lost dispute\'s open requests and destroys its held originals 30 days on, and a suspended account\'s (lost or not) 90 days after receipt', async () => {
    const { live, otherLive, account, other } = await arrange(9106);
    const open = await createStamped(live, 1);
    const filed = await createStamped(live, 1, { form: HOLD });
    await completeAndFile(filed, 'D-001');
    const suspended = await createStamped(otherLive, 1, { form: HOLD });
    await completeAndFile(suspended, 'D-002');
    const rng = createRng(9106);
    const now = app.clock.now();
    await insertGeneratedRow(app.sql, accountFreezesTable, generateLostDisputeFreeze({ accountID: account.accountID, setAt: now, lostAt: now }, rng));
    await insertGeneratedRow(app.sql, accountFreezesTable, generateStaffSuspensionFreeze({ accountID: other.accountID, setAt: now }, rng));
    // Also lost a dispute, but still frozen for another reason: only the
    // suspension's own path reaches it.
    await insertGeneratedRow(app.sql, accountFreezesTable, generateLostDisputeFreeze({ accountID: other.accountID, setAt: now, lostAt: now }, rng));
    await putDeadlineMarker(app.deadlines, { dueAt: new Date(now.getTime() + 30 * DAY), granularity: 'hour' }, now);

    await passAt(now.getTime() + 29 * DAY);
    expect(await readParts(filed.id)).toMatchObject({ dataDeleted: false });
    await passAt(now.getTime() + 30 * DAY + HOUR);
    expect(await app.sql('select status, status_detail from requests where id = $1', [open.id])).toEqual([{ status: 'canceled', status_detail: 'by_staff' }]);
    expect(await app.sql(`select type from events where request_id = $1 and type = 'signature_request.canceled'`, [open.id])).toHaveLength(1);
    expect(await readParts(filed.id)).toMatchObject({ dataDeleted: true });
    expect(await readParts(suspended.id)).toMatchObject({ dataDeleted: false });

    const [received] = await app.sql<{ at: Date }>('select received_at as at from requests where id = $1', [suspended.id]);
    await passAt((received?.at.getTime() ?? 0) + 90 * DAY + HOUR);
    expect(await readParts(suspended.id)).toMatchObject({ dataDeleted: true });
    expect(await shredReasons()).toMatchObject({ [filed.id]: 'delete_data', [suspended.id]: 'delete_data' });
  });
});
