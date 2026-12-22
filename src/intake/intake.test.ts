// The dev intake
// matches only what the server itself decodes, keeps one request per
// intake, lets a typed hint match only within a fixed request, completes
// through the shared transition with a regenerated result file, refuses
// requests that can no longer take a return, and strips photo metadata.
// The fake mail provider's letter is checked here too.
import { PDFDocument, PDFName, PDFNumber } from 'pdf-lib';
import { describe, expect, it } from 'vitest';
import { INTAKE_API_PATH } from '@/intake/intake-shared';
import { makePlainPDF, pdfBlob } from '@/test-utils/make-documents';
import { createIntakeFixtures, cropsFor, hintOf, latin1, makeCrop, readLatin1, toBase64 } from '@/test-utils/create-intake-fixtures';
import { TEST_INTAKE_ORIGIN, TEST_ORIGINS, useTestApp } from '@/test-utils/setup-app';

const app = useTestApp();
const { arrange, createStamped, callIntake, upload, readRequest, eventTypes } = createIntakeFixtures(app);

describe('intake match and complete', () => {
  it('matches decoded crops, marks the request received, and completes it signed with a regenerated result file', async () => {
    const { client } = await arrange(501);
    const stamped = await createStamped(client);
    const intake = await upload([stamped.pdf]);
    const matched = await callIntake(`/intakes/${intake}/match`, { crops: await cropsFor(stamped) });
    expect(matched.status, JSON.stringify(matched.body)).toBe(200);
    expect(matched.body).toMatchObject({ request_id: stamped.id, missing_pages: 0, failed: [] });
    expect(await readRequest(client, stamped.id)).toMatchObject({ status: 'processing', status_detail: 'received' });
    const completed = await callIntake(`/intakes/${intake}/complete`, { outcome: 'signed' });
    expect(completed.body).toMatchObject({ state: 'completed', result_url: `${INTAKE_API_PATH}/intakes/${intake}/result.pdf` });
    const request = await readRequest(client, stamped.id);
    expect(request).toMatchObject({ status: 'completed', result: { outcome: 'signed', scan: expect.stringMatching(/^file_/u) } });
    // The order advance uses: updated (received), then completed.
    expect(await eventTypes(stamped.id)).toEqual(['signature_request.created', 'signature_request.updated', 'signature_request.completed']);
    const scanID = (request['result'] as { scan: string }).scan;
    expect((await client.get(`/v1/files/${scanID}`)).body).toMatchObject({ id: scanID, page_count: stamped.codes.length });
    const result = await app.intake.request(`${TEST_INTAKE_ORIGIN}${INTAKE_API_PATH}/intakes/${intake}/result.pdf`);
    expect((await PDFDocument.load(new Uint8Array(await result.arrayBuffer()))).getPageCount()).toBe(stamped.codes.length);
    // The upload is gone with the intake's key.
    expect([...app.blobs.objects.keys()].filter((key) => key.startsWith(`intake/${intake}/`))).toEqual([]);
    const custody = await app.sql<{ method: string }>(`select body->>'match_method' as method from custody_events where request_id = $1 and type = 'intake.page_matched'`, [stamped.id]);
    expect(custody.map((row) => row.method)).toEqual(stamped.codes.map(() => 'qr'));
  });

  it('refuses a crop that does not decode to the code the browser claims, and matches nothing for another account\'s or mode\'s code row', async () => {
    const { client, other } = await arrange(502);
    const stamped = await createStamped(client);
    const [first, second] = stamped.codes;
    if (first === undefined || second === undefined) throw new TypeError('two stamped pages expected');
    // The crop shows the second page's code but claims the first's; a
    // well-formed code nobody issued; a code row whose request is another
    // account's, and one in another mode.
    const forged = `PT${'0'.repeat(26)}`;
    const crossAccount = `PT${'1'.repeat(26)}`;
    const crossMode = `PT${'2'.repeat(26)}`;
    await app.sql(`insert into page_codes (code_hmac, request_id, account_id, mode, page, hint_hmac) values ($1, $2, $3, 'test', 98, 'x'), ($4, $2, $5, 'live', 99, 'y')`,
      [await app.hashPageCode(crossAccount.slice(2)), stamped.id, other.accountID, await app.hashPageCode(crossMode.slice(2)), (await app.sql<{ account_id: string }>('select account_id from requests where id = $1', [stamped.id]))[0]?.account_id]);
    const intake = await upload([stamped.pdf]);
    const crops = [await makeCrop(1, second.text, { claimed: first.text }), await makeCrop(2, forged), await makeCrop(3, crossAccount), await makeCrop(3, crossMode)];
    const matched = await callIntake(`/intakes/${intake}/match`, { crops });
    expect(matched.body).toMatchObject({ request_id: null, pages: [], failed: [1] });
    expect(await readRequest(client, stamped.id)).toMatchObject({ status: 'awaiting_signer' });
  });

  it('refuses an intake whose pages match two requests, writing nothing and discarding the scan', async () => {
    const { client } = await arrange(503);
    const one = await createStamped(client);
    const two = await createStamped(client);
    const intake = await upload([one.pdf, two.pdf]);
    const [oneCrop] = await cropsFor(one);
    const [, twoCrop] = await cropsFor(two, 1);
    if (oneCrop === undefined || twoCrop === undefined) throw new TypeError('stamped pages expected');
    const refused = await callIntake(`/intakes/${intake}/match`, { crops: [oneCrop, twoCrop] });
    expect(refused.status).toBe(409);
    expect((refused.body['requests'] as string[]).toSorted()).toEqual([one.id, two.id].toSorted());
    expect(await app.sql('select * from intake_pages')).toEqual([]);
    expect(await app.sql(`select * from custody_events where type = 'intake.page_matched'`)).toEqual([]);
    expect([(await readRequest(client, one.id))['status'], (await readRequest(client, two.id))['status']]).toEqual(['awaiting_signer', 'awaiting_signer']);
    expect((await callIntake(`/intakes/${intake}`)).body).toMatchObject({ state: 'discarded' });
    expect([...app.blobs.objects.keys()].filter((key) => key.startsWith('intake/'))).toEqual([]);
  });

  it('sends a signed scan missing one page of three to requires_action / missing_page', async () => {
    const { client } = await arrange(504);
    // Two pages and the appended signature page.
    const stamped = await createStamped(client, 2);
    expect(stamped.codes).toHaveLength(3);
    const intake = await upload([stamped.pdf]);
    await callIntake(`/intakes/${intake}/match`, { crops: (await cropsFor(stamped)).slice(0, 2) });
    expect((await callIntake(`/intakes/${intake}`)).body).toMatchObject({ missing_pages: 1 });
    expect((await callIntake(`/intakes/${intake}/complete`, { outcome: 'signed' })).body).toMatchObject({ state: 'missing_page' });
    expect(await readRequest(client, stamped.id)).toMatchObject({ status: 'requires_action', status_detail: 'missing_page', result: null });
  });

  it.each([
    ['canceled', `update requests set status = 'canceled', status_detail = 'by_caller', canceled_at = now() where id = $1`, 'ERR_TRANSITION_INVALID'],
    ['completed', `update requests set status = 'completed', status_detail = null, outcome = 'signed', completed_at = now() where id = $1`, 'ERR_TRANSITION_INVALID'],
    ['expired', `update requests set status = 'expired', status_detail = null where id = $1`, 'ERR_TRANSITION_INVALID'],
    ['data-deleted', `update requests set data_deleted_at = now(), signer_name_sealed = null, signer_address_sealed = null, metadata_sealed = null, name_hmac = null, address_hmac = null, signer_token_hmac = null, signer_link_hmac = null, pdf_token_hmac = null, signer_city = null, signer_state = null where id = $1`, 'ERR_REQUEST_DATA_DELETED'],
  ])('refuses to complete a %s request', async (_name, arrangeSQL, code) => {
    const { client } = await arrange(505);
    const stamped = await createStamped(client);
    const intake = await upload([stamped.pdf]);
    await callIntake(`/intakes/${intake}/match`, { crops: await cropsFor(stamped) });
    await app.sql(arrangeSQL, [stamped.id]);
    const refused = await callIntake(`/intakes/${intake}/complete`, { outcome: 'signed' });
    expect(refused.body).toEqual({ error: code });
    expect((await callIntake(`/intakes/${intake}`)).body).toMatchObject({ state: 'open' });
  });

  it('refuses to complete a live request', async () => {
    const { client } = await arrange(506);
    const stamped = await createStamped(client);
    const intake = await upload([stamped.pdf]);
    await callIntake(`/intakes/${intake}/match`, { crops: await cropsFor(stamped) });
    // Arranged past the foreign keys, which name the mode.
    await app.sql('set session_replication_role = replica');
    await app.sql(`update requests set mode = 'live' where id = $1`, [stamped.id]);
    await app.sql('set session_replication_role = default');
    expect((await callIntake(`/intakes/${intake}/complete`, { outcome: 'signed' })).body).toEqual({ error: 'ERR_LIVE_MODE_UNAVAILABLE' });
  });
});

describe('intake typed hint', () => {
  it('matches only within a request fixed by a typed sr_ ID or a decoded page, and records manual_code', async () => {
    const { client } = await arrange(511);
    const stamped = await createStamped(client);
    const otherRequest = await createStamped(client);
    const [first, second] = stamped.codes;
    if (first === undefined || second === undefined) throw new TypeError('two stamped pages expected');
    const intake = await upload([stamped.pdf]);
    // No request fixed yet: the hint alone is not enough.
    expect((await callIntake(`/intakes/${intake}/hint`, { scan_page: 1, hint: hintOf(first.text), request_id: null })).body).toEqual({ error: 'ERR_PARAMETER_MISSING' });
    // Another request's ID with this request's hint, and a hint that is
    // not one of the request's codes: nothing.
    expect((await callIntake(`/intakes/${intake}/hint`, { scan_page: 1, hint: hintOf(first.text), request_id: otherRequest.id })).body).toMatchObject({ matched: false });
    expect((await callIntake(`/intakes/${intake}/hint`, { scan_page: 1, hint: '0000-0000', request_id: stamped.id })).body).toMatchObject({ matched: false });
    expect((await callIntake(`/intakes/${intake}/hint`, { scan_page: 1, hint: hintOf(first.text).toLowerCase(), request_id: stamped.id })).body)
      .toMatchObject({ matched: true, request_id: stamped.id });
    // Now fixed: a second hint needs no ID, and another request's hint
    // still matches nothing.
    const [otherFirst] = otherRequest.codes;
    expect((await callIntake(`/intakes/${intake}/hint`, { scan_page: 2, hint: hintOf(otherFirst?.text ?? ''), request_id: null })).body).toMatchObject({ matched: false });
    expect((await callIntake(`/intakes/${intake}/hint`, { scan_page: 2, hint: hintOf(second.text), request_id: null })).body).toMatchObject({ matched: true, missing_pages: 1 });
    const custody = await app.sql<{ method: string }>(`select body->>'match_method' as method from custody_events where request_id = $1 and type = 'intake.page_matched'`, [stamped.id]);
    expect(custody).toEqual([{ method: 'manual_code' }, { method: 'manual_code' }]);
    expect(await readRequest(client, stamped.id)).toMatchObject({ status: 'processing', status_detail: 'received' });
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

describe('intake upload', () => {
  it.each([
    ['a ZIP', latin1('PK\x03\x04synthetic archive')],
    ['HTML', latin1('<!doctype html><title>synthetic</title>')],
  ])('refuses %s with nothing stored', async (_name, bytes) => {
    const response = await callIntake('/intakes', { files: [{ name: 'scan.pdf', data_base64: toBase64(bytes) }] });
    expect(response.body).toEqual({ error: 'ERR_UNSUPPORTED_MEDIA_TYPE' });
    expect(await app.sql('select * from intakes')).toEqual([]);
    expect([...app.blobs.objects.keys()].filter((key) => key.startsWith('intake/'))).toEqual([]);
  });

  it('turns a photo with GPS EXIF into a result page with no EXIF, keeping its orientation', async () => {
    const { client } = await arrange(521);
    const stamped = await createStamped(client);
    const photo = makeJPEGWithGPS();
    expect(readLatin1(photo).includes(GPS_MARKER)).toBe(true);
    const intake = await upload([photo]);
    const [first] = stamped.codes;
    await callIntake(`/intakes/${intake}/hint`, { scan_page: 1, hint: hintOf(first?.text ?? ''), request_id: stamped.id });
    expect((await callIntake(`/intakes/${intake}/complete`, { outcome: 'refused' })).body).toMatchObject({ state: 'completed' });
    expect(await readRequest(client, stamped.id)).toMatchObject({ status: 'completed', result: { outcome: 'refused' } });
    const result = new Uint8Array(await (await app.intake.request(`${TEST_INTAKE_ORIGIN}${INTAKE_API_PATH}/intakes/${intake}/result.pdf`)).arrayBuffer());
    const text = readLatin1(result);
    expect([text.includes('Exif'), text.includes(GPS_MARKER), text.includes('DCTDecode')]).toEqual([false, false, true]);
    const page = (await PDFDocument.load(result)).getPage(0);
    expect(page.node.get(PDFName.of('Rotate'))).toEqual(PDFNumber.of(90));
  });

  it('refuses a POST from another origin', async () => {
    const response = await callIntake('/intakes', { files: [] }, { origin: 'https://elsewhere.example' });
    expect(response.body).toEqual({ error: 'ERR_CSRF_REJECTED' });
  });
});

describe('fake mail', () => {
  it('stores exactly one sealed letter with the cover sheet, moves to in_mail with the fake tracking ID, and deletes it with the data', async () => {
    const { client } = await arrange(531);
    const before = new Set(app.blobs.objects.keys());
    const form = new FormData();
    form.set('file', pdfBlob(makePlainPDF(2)));
    form.set('signer[name]', 'Test Signer');
    for (const [key, value] of Object.entries({
      delivery: 'mail', 'signer[address][line1]': '1 Synthetic Way', 'signer[address][city]': 'Testville', 'signer[address][state]': 'KY', 'signer[address][postal_code]': '40403',
    })) form.set(key, value);
    const created = await client.post('/v1/signature_requests', { form });
    expect(created.body).toMatchObject({ status: 'awaiting_signer', status_detail: 'printing' });
    const id = String(created.body['id']);
    await app.tasks.drain();
    expect((await client.get(`/v1/signature_requests/${id}`)).body).toMatchObject({ status: 'awaiting_signer', status_detail: 'in_mail' });
    const [row] = await app.sql<{ mail_tracking_id: string; letter_object_key: string; stamped_layout: string }>(
      'select mail_tracking_id, letter_object_key, stamped_layout from requests where id = $1', [id]);
    expect(row?.stamped_layout).toBe('incremental');
    expect(row?.mail_tracking_id).toMatch(/^trk_test_/u);
    const letters = [...app.blobs.objects.keys()].filter((key) => !before.has(key) && key.endsWith('/letter'));
    expect(letters).toEqual([row?.letter_object_key]);
    // Sealed: the stored bytes are not a PDF; opened, the letter is the
    // whole stamped PDF, cover sheet first, as the files Worker serves it:
    // for an incremental request the original followed by the stamped tail.
    expect(readLatin1((app.blobs.objects.get(letters[0] ?? '')?.bytes ?? new Uint8Array()).subarray(0, 5))).not.toBe('%PDF-');
    const letter = readLatin1(new Uint8Array(await (await app.intake.request(`${TEST_INTAKE_ORIGIN}${INTAKE_API_PATH}/letters/${id}.pdf`)).arrayBuffer()));
    const served = await app.files.request(`${TEST_ORIGINS.files}${new URL(String(created.body['pdf_url'])).pathname}`);
    expect(letter === readLatin1(new Uint8Array(await served.arrayBuffer()))).toBe(true);
    expect([letter.startsWith('%PDF-'), (await PDFDocument.load(latin1(letter))).getPageCount()]).toEqual([true, 4]);
    expect((await callIntake('/letters')).body).toMatchObject({ data: [{ request_id: id, tracking_id: row?.mail_tracking_id }] });
    expect((await client.post(`/v1/signature_requests/${id}/cancel`)).status).toBe(200);
    expect((await client.post(`/v1/signature_requests/${id}/delete_data`)).status).toBe(200);
    expect(app.blobs.objects.has(row?.letter_object_key ?? '')).toBe(false);
  });
});
