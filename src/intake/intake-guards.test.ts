// The dev intake's guards:
// scan pages numbered by the server, completion against the page
// set its result was built from, the configured origin,
// the upload caps and the fake mail live refusal, deleting a
// request's data discarding an open intake on it, and the crop
// size cap.
import { describe, expect, it } from 'vitest';
import { MAX_SCAN_BYTES } from '@/intake/intake-shared';
import { createFakeMailProvider } from '@/mail/mail-contract';
import { makePlainPDF } from '@/test-utils/make-documents';
import { createIntakeFixtures, cropsFor, hintOf, toBase64 } from '@/test-utils/create-intake-fixtures';
import { useTestApp } from '@/test-utils/setup-app';

const app = useTestApp();
const { arrange, createStamped, callIntake, upload, readRequest } = createIntakeFixtures(app);

function intakeObjects(intake?: string): string[] {
  return [...app.blobs.objects.keys()].filter((key) => key.startsWith(intake === undefined ? 'intake/' : `intake/${intake}/`));
}

async function expectNothingStored(): Promise<void> {
  expect(await app.sql('select id from intakes')).toEqual([]);
  expect(intakeObjects()).toEqual([]);
}

describe('intake scan page numbers', () => {
  it('numbers a crop by its file and page from the server\'s own page counts, and refuses a page its file does not have', async () => {
    const { client } = await arrange(551);
    const stamped = await createStamped(client);
    // A two-page file first, then the four stamped pages (cover sheet,
    // two pages, signature page).
    const intake = await upload([makePlainPDF(2), stamped.pdf]);
    const crops = await cropsFor(stamped, 1);
    const matched = await callIntake(`/intakes/${intake}/match`, { crops });
    expect(matched.body).toMatchObject({ request_id: stamped.id, missing_pages: 0 });
    expect((matched.body['pages'] as { scan_page: number }[]).map((page) => page.scan_page)).toEqual(stamped.codes.map((code) => code.scanPage + 2));
    const [crop] = crops;
    if (crop === undefined) throw new TypeError('a crop expected');
    // Page 3 of the two-page first file would otherwise be the second
    // file's first page.
    for (const place of [{ source: 0, page: 3 }, { source: 1, page: 5 }, { source: 2, page: 1 }]) {
      expect((await callIntake(`/intakes/${intake}/match`, { crops: [{ ...crop, ...place }] })).body).toEqual({ error: 'ERR_INVALID_REQUEST' });
    }
  });
});

describe('intake completion', () => {
  it('refuses to close when a page was matched after the result was built, then completes with every page', async () => {
    const { client } = await arrange(552);
    // Two pages and the appended signature page.
    const stamped = await createStamped(client, 2);
    const third = stamped.codes[2];
    if (third === undefined) throw new TypeError('three stamped pages expected');
    const intake = await upload([stamped.pdf]);
    await callIntake(`/intakes/${intake}/match`, { crops: (await cropsFor(stamped)).slice(0, 2) });
    // While the result is built from two pages, the third is matched.
    let raced = false;
    app.setPDFInterceptor(async (pathname, forward) => {
      if (pathname === '/scan/result' && !raced) {
        raced = true;
        const hinted = await callIntake(`/intakes/${intake}/hint`, { scan_page: third.scanPage, hint: hintOf(third.text), request_id: null });
        expect(hinted.body).toMatchObject({ matched: true });
      }
      return forward();
    });
    expect((await callIntake(`/intakes/${intake}/complete`, { outcome: 'refused' })).body).toEqual({ error: 'ERR_TRANSITION_INVALID' });
    expect((await callIntake(`/intakes/${intake}`)).body).toMatchObject({ state: 'open', missing_pages: 0 });
    expect(await readRequest(client, stamped.id)).toMatchObject({ status: 'processing', status_detail: 'received' });
    expect(await app.sql(`select id from files where purpose = 'scan'`)).toEqual([]);
    // The request's own uploaded file only (its original and skeleton); the
    // refused result's object is gone.
    expect([...app.blobs.objects.keys()].filter((key) => key.includes('/file_') && !key.endsWith('/skeleton'))).toHaveLength(1);
    expect((await callIntake(`/intakes/${intake}/complete`, { outcome: 'signed' })).body).toMatchObject({ state: 'completed' });
    const scanID = ((await readRequest(client, stamped.id))['result'] as { scan: string }).scan;
    expect((await client.get(`/v1/files/${scanID}`)).body).toMatchObject({ page_count: 3 });
  });
});

describe('intake origin', () => {
  it('answers only its configured origin, so a rebound host name can neither post nor read', async () => {
    const rebound = 'http://attacker.example:8788';
    const posted = await callIntake('/intakes', { files: [{ name: 'scan.pdf', data_base64: toBase64(makePlainPDF(1)) }] }, { origin: rebound, url: rebound });
    expect([posted.status, posted.body]).toEqual([403, { error: 'ERR_CSRF_REJECTED' }]);
    expect((await callIntake('/letters', undefined, { url: rebound })).body).toEqual({ error: 'ERR_CSRF_REJECTED' });
    await expectNothingStored();
  });
});

describe('intake upload caps', () => {
  it('refuses a PDF of 51 pages, files of 52 pages in all, and files over 20 MB in all, storing nothing', async () => {
    expect((await callIntake('/intakes', { files: [{ name: 'scan.pdf', data_base64: toBase64(makePlainPDF(51)) }] })).body).toEqual({ error: 'ERR_PDF_TOO_MANY_PAGES' });
    await expectNothingStored();
    const half = toBase64(makePlainPDF(26));
    expect((await callIntake('/intakes', { files: [{ name: 'a.pdf', data_base64: half }, { name: 'b.pdf', data_base64: half }] })).body).toEqual({ error: 'ERR_FILE_TOO_LARGE' });
    await expectNothingStored();
    // Two files that each pass, JPEGs by their first bytes.
    const photo = new Uint8Array(MAX_SCAN_BYTES / 2 + 1);
    photo.set([0xff, 0xd8, 0xff]);
    const big = toBase64(photo);
    expect((await callIntake('/intakes', { files: [{ name: 'a.jpg', data_base64: big }, { name: 'b.jpg', data_base64: big }] })).body).toEqual({ error: 'ERR_FILE_TOO_LARGE' });
    await expectNothingStored();
  });

  it('refuses a crop larger than a QR code needs, or not a PNG, before decoding it', async () => {
    const { client } = await arrange(553);
    const stamped = await createStamped(client);
    const intake = await upload([stamped.pdf]);
    const [crop] = await cropsFor(stamped);
    if (crop === undefined) throw new TypeError('a crop expected');
    const header = Uint8Array.from(atob(crop.png_base64), (character) => character.charCodeAt(0)).slice(0, 33);
    header.set([0, 0, 0x0b, 0xb8, 0, 0, 0x0b, 0xb8], 16);
    const huge = await callIntake(`/intakes/${intake}/match`, { crops: [{ ...crop, png_base64: toBase64(header) }] });
    expect([huge.status, huge.body]).toEqual([400, { error: 'ERR_FILE_TOO_LARGE' }]);
    const notPNG = await callIntake(`/intakes/${intake}/match`, { crops: [{ ...crop, png_base64: toBase64(new Uint8Array([0xff, 0xd8, 0xff, 0xe0])) }] });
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
  it('discards an open intake matched to it and removes its scans', async () => {
    const { client } = await arrange(554);
    const stamped = await createStamped(client);
    const intake = await upload([stamped.pdf]);
    await callIntake(`/intakes/${intake}/match`, { crops: await cropsFor(stamped) });
    expect(intakeObjects(intake)).toHaveLength(1);
    await app.sql(`update requests set status = 'canceled', status_detail = 'by_caller', canceled_at = now() where id = $1`, [stamped.id]);
    expect((await client.post(`/v1/signature_requests/${stamped.id}/delete_data`)).status).toBe(200);
    expect((await callIntake(`/intakes/${intake}`)).body).toMatchObject({ state: 'discarded' });
    expect(await app.sql(`select data_key_wrapped from intakes where id = $1`, [intake])).toEqual([{ data_key_wrapped: null }]);
    expect(intakeObjects(intake)).toEqual([]);
  });
});
