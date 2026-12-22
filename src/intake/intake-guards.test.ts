// The staff intake's guards: scan pages numbered by the server, claims
// (the step's role, one open claim per staff member, none on an intake
// someone else holds, and no step without one), the upload caps and the
// crop size cap, the fake mail live refusal, and deleting a request's data
// shredding its derived scan.
import { describe, expect, it } from 'vitest';
import { AUDIT_STAFF_INTAKE_CLAIMED, AUDIT_STAFF_INTAKE_RELEASED } from '@/audit/audit-shared';
import { MAX_SCAN_BYTES } from '@/intake/intake-shared';
import { createFakeMailProvider } from '@/mail/mail-contract';
import { makePlainPDF } from '@/test-utils/make-documents';
import { createIntakeFixtures, cropsFor, STAFF, toBase64 } from '@/test-utils/create-intake-fixtures';
import { useTestApp } from '@/test-utils/setup-app';

const app = useTestApp();
const { arrange, createStamped, callStaff, logPickup, open, scan, readRequest, eventTypes } = createIntakeFixtures(app);

async function expectNothingStored(): Promise<void> {
  expect(await app.sql('select id from intakes')).toEqual([]);
  expect([...app.blobs.objects.keys()].filter((key) => key.startsWith('intake/'))).toEqual([]);
}

async function openRaw(files: readonly { readonly name: string; readonly data_base64: string }[]) {
  const pickupID = await logPickup();
  return callStaff(STAFF.receiver, '/intakes', {
    pickup_id: pickupID, envelope: { name: 'envelope.pdf', data_base64: toBase64(makePlainPDF(1)) }, files,
    postmark_date: null, postmark_text: null, postage_kind: null, return_address: null,
  });
}

describe('intake scan page numbers', () => {
  it('numbers a crop by its file and page from the server\'s own page counts, and refuses a page its file does not have', async () => {
    const { live } = await arrange(551);
    const stamped = await createStamped(live);
    const intake = await open([makePlainPDF(2), stamped.pdf]);
    const crops = await cropsFor(stamped, 1);
    const matched = await callStaff(STAFF.receiver, `/intakes/${intake}/match`, { crops });
    expect(matched.body).toMatchObject({ requests: [{ request_id: stamped.id, missing_pages: 0 }] });
    expect((matched.body['pages'] as { scan_page: number }[]).map((page) => page.scan_page)).toEqual(stamped.codes.map((code) => code.scanPage + 2));
    const [crop] = crops;
    if (crop === undefined) throw new TypeError('a crop expected');
    // Page 3 of the two-page first file would otherwise be the second
    // file's first page.
    for (const place of [{ source: 0, page: 3 }, { source: 1, page: 5 }, { source: 2, page: 1 }]) {
      expect((await callStaff(STAFF.receiver, `/intakes/${intake}/match`, { crops: [{ ...crop, ...place }] })).body).toEqual({ error: 'ERR_INVALID_REQUEST' });
    }
  });
});

describe('intake claims', () => {
  it('refuses a claim without the step\'s role, on an intake someone holds, or while holding another', async () => {
    const { live } = await arrange(552);
    const one = await createStamped(live);
    const two = await createStamped(live);
    const claim = async (email: string, intake: string) => (await callStaff(email, `/intakes/${intake}/claim`, {})).body;
    // The receiver holds the envelope they opened, and cannot open another.
    const held = await open([one.pdf]);
    expect(await claim(STAFF.everyone, held)).toEqual({ error: 'ERR_STAFF_CLAIM_REFUSED' });
    const pickupID = await logPickup();
    const second = await callStaff(STAFF.receiver, '/intakes', {
      pickup_id: pickupID, envelope: { name: 'e.pdf', data_base64: toBase64(makePlainPDF(1)) }, files: [{ name: 's.pdf', data_base64: toBase64(two.pdf) }],
      postmark_date: null, postmark_text: null, postage_kind: null, return_address: null,
    });
    expect(second.body).toEqual({ error: 'ERR_STAFF_CLAIM_REFUSED' });
    await callStaff(STAFF.receiver, `/intakes/${held}/match`, { crops: await cropsFor(one) });
    await callStaff(STAFF.receiver, `/intakes/${held}/finish`, {});
    const { intake: other } = await scan([two]);
    // At the check step: not the receiver's role; one claim at a time.
    expect(await claim(STAFF.receiver, held)).toEqual({ error: 'ERR_STAFF_CLAIM_REFUSED' });
    expect(await claim(STAFF.verifier, held)).toMatchObject({ step: 'check' });
    expect(await claim(STAFF.verifier, other)).toEqual({ error: 'ERR_STAFF_CLAIM_REFUSED' });
    expect(await claim(STAFF.everyone, held)).toEqual({ error: 'ERR_STAFF_CLAIM_REFUSED' });
    // An admin may release a claim; then another verifier may take it.
    expect((await callStaff(STAFF.admin, `/intakes/${held}/release`, {})).status).toBe(200);
    expect(await claim(STAFF.everyone, held)).toMatchObject({ step: 'check' });
    const audit = await app.sql<{ action: string }>(`select action from audit_events where action in ($1, $2) order by at, action`, [AUDIT_STAFF_INTAKE_CLAIMED, AUDIT_STAFF_INTAKE_RELEASED]);
    expect(audit.map((row) => row.action).toSorted()).toEqual([AUDIT_STAFF_INTAKE_CLAIMED, AUDIT_STAFF_INTAKE_CLAIMED, AUDIT_STAFF_INTAKE_RELEASED]);
  });

  it('refuses a step from a staff member who does not hold the intake, writing nothing', async () => {
    const { live } = await arrange(553);
    const stamped = await createStamped(live);
    const { intake } = await scan([stamped]);
    expect((await callStaff(STAFF.verifier, `/intakes/${intake}/outcome`, { request_id: stamped.id, outcome: 'signed' })).body).toEqual({ error: 'ERR_STAFF_CLAIM_REQUIRED' });
    expect((await callStaff(STAFF.verifier, `/intakes/${intake}`)).body).toEqual({ error: 'ERR_STAFF_CLAIM_REQUIRED' });
    expect(await eventTypes(stamped.id)).toEqual(['signature_request.created', 'signature_request.updated']);
    expect(await readRequest(live, stamped.id)).toMatchObject({ status: 'processing', status_detail: 'received' });
  });
});

describe('intake upload caps', () => {
  it('refuses a ZIP, a PDF of 51 pages, files of 52 pages in all, and files over 20 MB in all, storing nothing', async () => {
    await arrange(554);
    expect((await openRaw([{ name: 'scan.zip', data_base64: toBase64(new TextEncoder().encode('PK\u0003\u0004synthetic')) }])).body).toEqual({ error: 'ERR_UNSUPPORTED_MEDIA_TYPE' });
    await expectNothingStored();
    expect((await openRaw([{ name: 'scan.pdf', data_base64: toBase64(makePlainPDF(51)) }])).body).toEqual({ error: 'ERR_PDF_TOO_MANY_PAGES' });
    await expectNothingStored();
    const half = toBase64(makePlainPDF(26));
    expect((await openRaw([{ name: 'a.pdf', data_base64: half }, { name: 'b.pdf', data_base64: half }])).body).toEqual({ error: 'ERR_FILE_TOO_LARGE' });
    await expectNothingStored();
    // Two files that each pass, JPEGs by their first bytes.
    const photo = new Uint8Array(MAX_SCAN_BYTES / 2 + 1);
    photo.set([0xff, 0xd8, 0xff]);
    const big = toBase64(photo);
    expect((await openRaw([{ name: 'a.jpg', data_base64: big }, { name: 'b.jpg', data_base64: big }])).body).toEqual({ error: 'ERR_FILE_TOO_LARGE' });
    await expectNothingStored();
  });

  it('refuses a crop larger than a QR code needs, or not a PNG, before decoding it', async () => {
    const { live } = await arrange(555);
    const stamped = await createStamped(live);
    const intake = await open([stamped.pdf]);
    const [crop] = await cropsFor(stamped);
    if (crop === undefined) throw new TypeError('a crop expected');
    const header = Uint8Array.from(atob(crop.png_base64), (character) => character.charCodeAt(0)).slice(0, 33);
    header.set([0, 0, 0x0b, 0xb8, 0, 0, 0x0b, 0xb8], 16);
    const huge = await callStaff(STAFF.receiver, `/intakes/${intake}/match`, { crops: [{ ...crop, png_base64: toBase64(header) }] });
    expect([huge.status, huge.body]).toEqual([400, { error: 'ERR_FILE_TOO_LARGE' }]);
    const notPNG = await callStaff(STAFF.receiver, `/intakes/${intake}/match`, { crops: [{ ...crop, png_base64: toBase64(new Uint8Array([0xff, 0xd8, 0xff, 0xe0])) }] });
    expect(notPNG.body).toEqual({ error: 'ERR_UNSUPPORTED_MEDIA_TYPE' });
  });
});

describe('fake mail in live mode', () => {
  it('refuses a live sealing context and stores nothing', async () => {
    const mail = createFakeMailProvider({ vault: app.vault, blobs: app.blobs });
    const sealing = { accountID: 'acct_synthetic', mode: 'live' as const, subjectID: 'sr_synthetic', dataKeyWrapped: 'synthetic', keyVersion: 1 };
    await expect(mail.sendLetter({
      sealing, bytes: makePlainPDF(1), returnEnvelope: false,
      to: { name: 'Test Signer', line1: '1 Synthetic Way', city: 'Testville', state: 'KY', postal_code: '40403' },
    })).rejects.toThrow('ERR_LIVE_MODE_UNAVAILABLE');
    expect([...app.blobs.objects.keys()]).toEqual([]);
  });
});

describe('deleting a request\'s data', () => {
  it('shreds and removes the derived scan an intake split for it', async () => {
    const { live } = await arrange(556);
    const stamped = await createStamped(live);
    await scan([stamped]);
    const [scanFile] = await app.sql<{ id: string; object_key: string }>(`select f.id, f.object_key from files f join intake_pages p on p.derived_scan_file_id = f.id where p.request_id = $1 limit 1`, [stamped.id]);
    expect(app.blobs.objects.has(scanFile?.object_key ?? '')).toBe(true);
    await app.sql(`update requests set status = 'canceled', status_detail = 'by_caller', canceled_at = now() where id = $1`, [stamped.id]);
    expect((await live.post(`/v1/signature_requests/${stamped.id}/delete_data`)).status).toBe(200);
    expect(await app.sql('select data_key_wrapped, deleted_at is not null as deleted from files where id = $1', [scanFile?.id])).toEqual([{ data_key_wrapped: null, deleted: true }]);
    expect(app.blobs.objects.has(scanFile?.object_key ?? '')).toBe(false);
  });
});
