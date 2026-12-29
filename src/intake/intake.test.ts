// The staff intake end to end through the staff app: an envelope
// opened in the audit log, matching only what the server itself decodes,
// live pages split into one derived scan per request with the upload
// deleted, test-mode pages logged and shredded, duplicates kept as scans
// only, and the answer through the shared transition.
import { PDFDocument, PDFName, PDFNumber } from 'pdf-lib';
import { describe, expect, it } from 'vitest';
import { generateAccountFreeze } from '@/accounts/generate-account-freeze';
import {
  AUDIT_STAFF_DOCUMENT_VIEWED, AUDIT_STAFF_INTAKE_OPENED, AUDIT_STAFF_INTAKE_SPLIT, AUDIT_STAFF_INTAKE_UNMATCHED,
} from '@/audit/audit-shared';
import { accountFreezesTable } from '@/accounts/accounts-schema';
import { createAppError } from '@/errors/app-error';
import { createStaffLinkPath } from '@/files/files-contract';
import { createRng } from '@/seed/create-rng';
import { insertGeneratedRow } from '@/seed/insert-generated-row';
import { makePlainPDF } from '@/test-utils/make-documents';
import { createIntakeFixtures, cropsFor, hintOf, latin1, makeCrop, readLatin1, STAFF, toBase64 } from '@/test-utils/create-intake-fixtures';
import { TEST_ORIGINS, TEST_SECRETS, TEST_STAFF_ORIGIN, useTestApp } from '@/test-utils/setup-app';

const app = useTestApp();
const { arrange, createStamped, callStaff, open, scan, review, reviewed, readRequest, eventTypes, intakeObjects } = createIntakeFixtures(app);

async function readScanFiles(requestID: string): Promise<{ id: string; account_id: string; page_count: number }[]> {
  return app.sql(`select f.id, f.account_id, f.page_count from files f where f.purpose = 'scan'
    and f.id in (select p.derived_scan_file_id from intake_pages p where p.request_id = $1) order by f.id`, [requestID]);
}

describe('opening an envelope', () => {
  it('writes the audit log with the staff member as actor, seals the envelope and holds it for whoever opened it', async () => {
    const { staffIDs } = await arrange(501);
    const intake = await open([makePlainPDF(1)]);
    const clerk = staffIDs.get('clerk');
    expect(await app.sql('select actor_id, subject_id from audit_events where action = $1', [AUDIT_STAFF_INTAKE_OPENED])).toEqual([{ actor_id: clerk, subject_id: intake }]);
    expect(intakeObjects(intake).toSorted()).toEqual([`intake/${intake}/0`, `intake/${intake}/envelope`]);
    expect(await app.sql('select received_by, assigned_to, postmark_date::text as postmark from intakes where id = $1', [intake]))
      .toEqual([{ received_by: clerk, assigned_to: clerk, postmark: '2026-01-02' }]);
  });

  it('refuses someone with no role, storing nothing', async () => {
    await arrange(502);
    const refused = await callStaff(STAFF.nobody, '/intakes', {
      envelope: { name: 'e.pdf', data_base64: toBase64(makePlainPDF(1)) }, files: [{ name: 's.pdf', data_base64: toBase64(makePlainPDF(1)) }], postmark_date: null,
    });
    expect(refused.body).toEqual({ error: 'ERR_STAFF_ROLE_REQUIRED' });
    expect(await app.sql('select id from intakes')).toEqual([]);
  });
});

describe('the scan, split and review of one live request', () => {
  it('matches decoded crops, splits a derived scan, deletes the upload, and completes signed with the derived scan as the result', async () => {
    const { live, staffIDs } = await arrange(511);
    const stamped = await createStamped(live);
    const { intake, outcome } = await scan([stamped]);
    expect(outcome).toBe('split');
    expect(await readRequest(live, stamped.id)).toMatchObject({ status: 'processing', status_detail: 'received' });
    const [derived] = await readScanFiles(stamped.id);
    expect(derived?.page_count).toBe(stamped.codes.length);
    // The upload is gone; the envelope image stays.
    expect(intakeObjects(intake)).toEqual([`intake/${intake}/envelope`]);
    expect(await app.sql(`select state, sources, assigned_to from intakes where id = $1`, [intake])).toEqual([{ state: 'split', sources: [], assigned_to: staffIDs.get('clerk') }]);
    expect(await app.sql(`select subject_id from audit_events where action = $1`, [AUDIT_STAFF_INTAKE_SPLIT])).toEqual([{ subject_id: intake }]);
    const custody = await app.sql<{ method: string }>(`select body->>'match_method' as method from custody_events where request_id = $1 and type = 'intake.page_matched'`, [stamped.id]);
    expect(custody.map((row) => row.method)).toEqual(stamped.codes.map(() => 'qr'));

    // Whoever scanned it answers for its pages, still holding it.
    await reviewed(intake, stamped.id);
    expect(await readRequest(live, stamped.id)).toMatchObject({ status: 'completed', result: { outcome: 'signed', scan: derived?.id } });
    expect(await eventTypes(stamped.id)).toEqual(['signature_request.created', 'signature_request.updated', 'signature_request.completed']);
    expect((await callStaff(STAFF.clerk, `/intakes/${intake}`)).body).toMatchObject({ step: 'file' });
  });

  it('splits on a second finish after a first split failed', async () => {
    const { live } = await arrange(515);
    const stamped = await createStamped(live);
    const intake = await open([stamped.pdf]);
    await callStaff(STAFF.clerk, `/intakes/${intake}/match`, { crops: await cropsFor(stamped) });
    app.setVaultInterceptor(async () => {
      throw createAppError('ERR_INTERNAL');
    });
    expect((await callStaff(STAFF.clerk, `/intakes/${intake}/finish`, {})).status).toBe(500);
    app.setVaultInterceptor(null);
    expect((await callStaff(STAFF.clerk, `/intakes/${intake}`)).body).toMatchObject({ step: 'scan', scanned: true });
    expect((await callStaff(STAFF.clerk, `/intakes/${intake}/finish`, {})).body).toEqual({ outcome: 'split' });
    expect(await readScanFiles(stamped.id)).toHaveLength(1);
    expect(await readRequest(live, stamped.id)).toMatchObject({ status: 'processing', status_detail: 'received' });
  });

  it('sends a signed return missing one page of three to requires_action / missing_page', async () => {
    const { live } = await arrange(512);
    const stamped = await createStamped(live, 2);
    expect(stamped.codes).toHaveLength(3);
    const intake = await open([stamped.pdf]);
    await callStaff(STAFF.clerk, `/intakes/${intake}/match`, { crops: (await cropsFor(stamped)).slice(0, 2) });
    expect((await callStaff(STAFF.clerk, `/intakes/${intake}`)).body).toMatchObject({ requests: [{ request_id: stamped.id, missing_pages: 1 }] });
    await callStaff(STAFF.clerk, `/intakes/${intake}/finish`, {});
    await reviewed(intake, stamped.id);
    expect(await readRequest(live, stamped.id)).toMatchObject({ status: 'requires_action', status_detail: 'missing_page', result: null });
  });

  it('refuses the answer of a canceled request, writing nothing', async () => {
    const { live } = await arrange(513);
    const stamped = await createStamped(live);
    const { intake } = await scan([stamped]);
    await app.sql(`update requests set status = 'canceled', status_detail = 'by_caller', canceled_at = now() where id = $1`, [stamped.id]);
    expect((await review(intake, stamped.id)).body).toEqual({ error: 'ERR_TRANSITION_INVALID' });
    expect(await eventTypes(stamped.id)).toEqual(['signature_request.created', 'signature_request.updated']);
  });

  it('lets a frozen account\'s pages be scanned, matched and split, and refuses only the answer', async () => {
    const { live, account } = await arrange(514);
    const stamped = await createStamped(live);
    await insertGeneratedRow(app.sql, accountFreezesTable, generateAccountFreeze({ accountID: account.accountID }, createRng(514)));
    const { intake, outcome } = await scan([stamped]);
    expect(outcome).toBe('split');
    expect(await readScanFiles(stamped.id)).toHaveLength(1);
    expect((await review(intake, stamped.id)).body).toEqual({ error: 'ERR_ACCOUNT_FROZEN' });
    expect(await readRequest(live, stamped.id)).toMatchObject({ status: 'processing', status_detail: 'received' });
  });
});

describe('an envelope of two accounts', () => {
  it('splits at once into two derived scans, each with only its own pages', async () => {
    const { live, otherLive, account, other } = await arrange(521);
    const one = await createStamped(live, 1);
    const two = await createStamped(otherLive, 3);
    const { intake, outcome } = await scan([one, two]);
    expect(outcome).toBe('split');
    expect((await readScanFiles(one.id)).map((file) => [file.account_id, file.page_count])).toEqual([[account.accountID, one.codes.length]]);
    expect((await readScanFiles(two.id)).map((file) => [file.account_id, file.page_count])).toEqual([[other.accountID, two.codes.length]]);
    expect(await readRequest(live, one.id)).toMatchObject({ status: 'processing', status_detail: 'received' });
    expect(await readRequest(otherLive, two.id)).toMatchObject({ status: 'processing', status_detail: 'received' });
    expect(intakeObjects(intake)).toEqual([`intake/${intake}/envelope`]);
  });
});

describe('codes the intake does not take', () => {
  it('logs a test-mode page for shredding with no derived scan and no status change, and closes the envelope at its split', async () => {
    const { test } = await arrange(531);
    const stamped = await createStamped(test);
    const { intake, outcome } = await scan([stamped]);
    expect(outcome).toBe('closed');
    expect(await app.sql(`select count(*)::int as pages from intake_pages where intake_id = $1 and test_page and shred_due is not null and derived_scan_file_id is null`, [intake]))
      .toEqual([{ pages: stamped.codes.length }]);
    const custody = await app.sql<{ type: string }>(`select distinct type from custody_events where request_id = $1 and type like '%page%'`, [stamped.id]);
    expect(custody).toEqual([{ type: 'test_page.received' }]);
    expect(await readRequest(test, stamped.id)).toMatchObject({ status: 'awaiting_signer' });
    expect(await app.sql('select state, assigned_to, closed_at is not null as closed from intakes where id = $1', [intake])).toEqual([{ state: 'discarded', assigned_to: null, closed: true }]);
    expect((await callStaff(STAFF.clerk, '/intakes')).body).toEqual({ data: [] });
  });

  it('fails a crop that does not decode to the code it claims, and matches a code only in the mode its prefix names', async () => {
    const { live } = await arrange(532);
    const stamped = await createStamped(live);
    const [first, second] = stamped.codes;
    if (first === undefined || second === undefined) throw new TypeError('two stamped pages expected');
    const intake = await open([stamped.pdf]);
    // The second page's code claiming the first's; the first page's live
    // code read as a test-mode code; a well-formed code nobody issued.
    const crops = [await makeCrop(1, second.text, { claimed: first.text }), await makeCrop(2, `PT${first.text.slice(2)}`), await makeCrop(3, `PL${'0'.repeat(26)}`)];
    const matched = await callStaff(STAFF.clerk, `/intakes/${intake}/match`, { crops });
    expect(matched.body).toMatchObject({ pages: [], failed: [1] });
    expect(await readRequest(live, stamped.id)).toMatchObject({ status: 'awaiting_signer' });
  });

  it('keeps a page an earlier envelope brought as a duplicate scan, with no status change and nothing left to do', async () => {
    const { live } = await arrange(533);
    const stamped = await createStamped(live);
    const { intake: first } = await scan([stamped]);
    await callStaff(STAFF.clerk, `/intakes/${first}/release`, {});
    const { intake: second, outcome } = await scan([stamped]);
    expect(outcome).toBe('closed');
    expect(await app.sql(`select bool_and(duplicate) as duplicate, min(shred_due) > $2 as later from intake_pages where intake_id = $1`, [second, app.clock.now()]))
      .toEqual([{ duplicate: true, later: true }]);
    expect(await eventTypes(stamped.id)).toEqual(['signature_request.created', 'signature_request.updated']);
    expect((await callStaff(STAFF.clerk, '/intakes')).body).toMatchObject({ data: [{ intake_id: first, step: 'check' }] });
  });
});

describe('an envelope with no page code', () => {
  it('goes to the unmatched list unclaimed, with its upload kept', async () => {
    await arrange(536);
    const intake = await open([makePlainPDF(2)]);
    expect((await callStaff(STAFF.clerk, `/intakes/${intake}/match`, { crops: [] })).body).toMatchObject({ pages: [], failed: [] });
    expect((await callStaff(STAFF.clerk, `/intakes/${intake}/finish`, {})).body).toEqual({ outcome: 'unmatched' });
    expect(await app.sql('select state, assigned_to from intakes where id = $1', [intake])).toEqual([{ state: 'unmatched', assigned_to: null }]);
    expect(intakeObjects(intake).toSorted()).toEqual([`intake/${intake}/0`, `intake/${intake}/envelope`]);
    expect(await app.sql(`select subject_id from audit_events where action = $1`, [AUDIT_STAFF_INTAKE_UNMATCHED])).toEqual([{ subject_id: intake }]);
    expect((await callStaff(STAFF.clerk, '/intakes')).body).toEqual({ data: [] });
  });
});

describe('typed hint', () => {
  it('matches only within a request fixed by a typed sr_ ID or a decoded page, and records manual_code', async () => {
    const { live } = await arrange(541);
    const stamped = await createStamped(live);
    const otherRequest = await createStamped(live);
    const [first, second] = stamped.codes;
    if (first === undefined || second === undefined) throw new TypeError('two stamped pages expected');
    const intake = await open([stamped.pdf]);
    const hint = async (body: unknown) => (await callStaff(STAFF.clerk, `/intakes/${intake}/hint`, body)).body;
    expect(await hint({ scan_page: 1, hint: hintOf(first.text), request_id: null })).toEqual({ error: 'ERR_PARAMETER_MISSING' });
    expect(await hint({ scan_page: 1, hint: hintOf(first.text), request_id: otherRequest.id })).toMatchObject({ matched: false });
    expect(await hint({ scan_page: 1, hint: '0000-0000', request_id: stamped.id })).toMatchObject({ matched: false });
    expect(await hint({ scan_page: 1, hint: hintOf(first.text).toLowerCase(), request_id: stamped.id })).toMatchObject({ matched: true });
    const [otherFirst] = otherRequest.codes;
    expect(await hint({ scan_page: 2, hint: hintOf(otherFirst?.text ?? ''), request_id: null })).toMatchObject({ matched: false });
    expect(await hint({ scan_page: 2, hint: hintOf(second.text), request_id: null })).toMatchObject({ matched: true, requests: [{ request_id: stamped.id }] });
    const custody = await app.sql<{ method: string }>(`select body->>'match_method' as method from custody_events where request_id = $1 and type = 'intake.page_matched'`, [stamped.id]);
    expect(custody).toEqual([{ method: 'manual_code' }, { method: 'manual_code' }]);
  });
});

// A 1x1 JPEG with an APP1 Exif segment holding orientation 6 (a quarter
// turn), a GPS IFD and a synthetic marker string, ending in EOI.
const BASE_JPEG = '/9j/4AAQSkZJRgABAQEASABIAAD/2wBDAP//////////////////////////////////////////////////////////////////////////////////////wgALCAABAAEBAREA/8QAFBABAAAAAAAAAAAAAAAAAAAAAP/aAAgBAQABPxA=';
const GPS_MARKER = 'SYNTHETIC-GPS-40.0000N';

function makeJPEGWithGPS(): Uint8Array {
  const tiff = [
    0x4d, 0x4d, 0x00, 0x2a, 0, 0, 0, 8,
    0, 2, 0x01, 0x12, 0, 3, 0, 0, 0, 1, 0, 6, 0, 0, 0x88, 0x25, 0, 4, 0, 0, 0, 1, 0, 0, 0, 38, 0, 0, 0, 0,
    0, 1, 0, 1, 0, 2, 0, 0, 0, 2, 0x4e, 0, 0, 0, 0, 0, 0, 0,
  ];
  const payload = [...latin1('Exif\0\0'), ...tiff, ...latin1(GPS_MARKER)];
  const app1 = [0xff, 0xe1, (payload.length + 2) >> 8, (payload.length + 2) & 0xff, ...payload];
  const base = latin1(atob(BASE_JPEG));
  return new Uint8Array([...base.subarray(0, 2), ...app1, ...base.subarray(2), 0xff, 0xd9]);
}

describe('a photographed page', () => {
  it('becomes a derived scan page with no EXIF, keeping its orientation', async () => {
    const { live } = await arrange(545);
    const stamped = await createStamped(live);
    const photo = makeJPEGWithGPS();
    expect(readLatin1(photo).includes(GPS_MARKER)).toBe(true);
    const intake = await open([photo]);
    const [first] = stamped.codes;
    await callStaff(STAFF.clerk, `/intakes/${intake}/hint`, { scan_page: 1, hint: hintOf(first?.text ?? ''), request_id: stamped.id });
    expect((await callStaff(STAFF.clerk, `/intakes/${intake}/finish`, {})).body).toEqual({ outcome: 'split' });
    const view = await callStaff(STAFF.clerk, `/intakes/${intake}/view`, { scan_page: 1, kind: 'scan' });
    const scan = new Uint8Array(await (await app.files.request(String(view.body['url']))).arrayBuffer());
    const text = readLatin1(scan);
    expect([text.includes('Exif'), text.includes(GPS_MARKER), text.includes('DCTDecode')]).toEqual([false, false, true]);
    expect((await PDFDocument.load(scan)).getPage(0).node.get(PDFName.of('Rotate'))).toEqual(PDFNumber.of(90));
  });
});

describe('the files Worker\'s staff door', () => {
  it('serves a claimed page\'s derived scan, audited, and stops once the claim is released or the staff member disabled', async () => {
    const { live, staffIDs } = await arrange(551);
    const stamped = await createStamped(live);
    const { intake } = await scan([stamped]);
    const scanPage = stamped.codes[0]?.scanPage ?? 0;
    const view = await callStaff(STAFF.clerk, `/intakes/${intake}/view`, { scan_page: scanPage, kind: 'scan' });
    expect(view.status, JSON.stringify(view.body)).toBe(200);
    const url = String(view.body['url']);
    expect(url.startsWith(`${TEST_ORIGINS.files}/s/`)).toBe(true);
    const served = await app.files.request(url);
    expect(served.status).toBe(200);
    expect((await PDFDocument.load(new Uint8Array(await served.arrayBuffer()))).getPageCount()).toBe(stamped.codes.length);
    expect(await app.sql(`select count(*)::int as views from audit_events where action = $1`, [AUDIT_STAFF_DOCUMENT_VIEWED])).toEqual([{ views: 1 }]);
    // Someone who does not hold the intake gets nothing, and no audit row.
    const stranger = await callStaff(STAFF.colleague, `/intakes/${intake}/view`, { scan_page: scanPage, kind: 'scan' });
    expect([stranger.status, stranger.body]).toEqual([404, { error: 'ERR_NOT_FOUND' }]);
    // A link to an object the intake and page rows do not name, even when
    // signed with the right key, finds nothing.
    const clerkID = staffIDs.get('clerk') ?? '';
    const forged = await createStaffLinkPath(TEST_SECRETS.staffFilesLinkKey, {
      intakeID: intake, scanPage, kind: 'scan', objectKey: `intake/${intake}/envelope`, staffID: clerkID, expiresAt: app.clock.now().getTime() + 60_000,
    });
    expect((await app.files.request(`${TEST_ORIGINS.files}${forged}`)).status).toBe(404);
    // A link minted on /s/ is refused on the signer's download door.
    expect((await app.files.request(url.replace('/s/', '/d/'))).status).toBe(403);
    await app.sql('update staff set disabled_at = now() where id = $1', [staffIDs.get('clerk')]);
    expect((await app.files.request(url)).status).toBe(404);
    await app.sql('update staff set disabled_at = null where id = $1', [staffIDs.get('clerk')]);
    expect((await app.files.request(url)).status).toBe(200);
    await callStaff(STAFF.clerk, `/intakes/${intake}/release`, {});
    expect((await app.files.request(url)).status).toBe(404);
    expect(await app.sql(`select count(*)::int as views from audit_events where action = $1`, [AUDIT_STAFF_DOCUMENT_VIEWED])).toEqual([{ views: 1 }]);
  });
});

describe('upload guards', () => {
  it('refuses a POST from another origin', async () => {
    await arrange(561);
    const response = await app.staffAs(STAFF.clerk).request(`${TEST_STAFF_ORIGIN}/staff-api/intakes`, {
      method: 'POST', headers: { origin: 'https://elsewhere.example', 'content-type': 'application/json' }, body: '{}',
    });
    expect([response.status, await response.json()]).toEqual([403, { error: 'ERR_CSRF_REJECTED' }]);
    expect(await app.sql('select id from intakes')).toEqual([]);
  });
});
