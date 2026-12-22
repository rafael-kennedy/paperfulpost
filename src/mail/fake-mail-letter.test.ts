// The fake mail provider (test mode): a mailed request stores exactly one
// sealed letter, the whole stamped PDF with its cover sheet, moves to
// in_mail with a fake tracking ID, and the letter goes with the request's
// data.
import { PDFDocument } from 'pdf-lib';
import { describe, expect, it } from 'vitest';
import { openLetter } from '@/mail/mail-contract';
import { seedAccount, seedPriceList } from '@/seed/scenarios/scenario-builders';
import { makePlainPDF, pdfBlob } from '@/test-utils/make-documents';
import { startScenario } from '@/test-utils/scenario';
import { TEST_ORIGINS, useTestApp } from '@/test-utils/setup-app';
import { createTestClient } from '@/test-utils/test-client';

const app = useTestApp();

function readLatin1(bytes: Uint8Array): string {
  return new TextDecoder('latin1').decode(bytes);
}

describe('fake mail', () => {
  it('stores exactly one sealed letter with the cover sheet, moves to in_mail with the fake tracking ID, and deletes it with the data', async () => {
    const context = startScenario(app, 531);
    await seedPriceList(context);
    const account = await seedAccount(context);
    const client = createTestClient(app, account.testKey.raw);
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
    const [row] = await app.sql<{ mail_tracking_id: string; letter_object_key: string; stamped_layout: string; data_key_wrapped: string; key_version: number }>(
      'select mail_tracking_id, letter_object_key, stamped_layout, data_key_wrapped, key_version from requests where id = $1', [id]);
    if (row === undefined) throw new TypeError('the request row expected');
    expect(row.stamped_layout).toBe('incremental');
    expect(row.mail_tracking_id).toMatch(/^trk_test_/u);
    const letters = [...app.blobs.objects.keys()].filter((key) => !before.has(key) && key.endsWith('/letter'));
    expect(letters).toEqual([row.letter_object_key]);
    // Sealed: the stored bytes are not a PDF; opened, the letter is the
    // whole stamped PDF, cover sheet first, as the files Worker serves it:
    // for an incremental request the original followed by the stamped tail.
    expect(readLatin1((app.blobs.objects.get(row.letter_object_key)?.bytes ?? new Uint8Array()).subarray(0, 5))).not.toBe('%PDF-');
    const sealing = { accountID: account.accountID, mode: 'test' as const, subjectID: id, dataKeyWrapped: row.data_key_wrapped, keyVersion: row.key_version };
    const letter = readLatin1(await openLetter({ vault: app.vault, blobs: app.blobs }, sealing, row.letter_object_key));
    const served = await app.files.request(`${TEST_ORIGINS.files}${new URL(String(created.body['pdf_url'])).pathname}`);
    expect(letter === readLatin1(new Uint8Array(await served.arrayBuffer()))).toBe(true);
    expect([letter.startsWith('%PDF-'), (await PDFDocument.load(Uint8Array.from(letter, (character) => character.charCodeAt(0)))).getPageCount()]).toEqual([true, 4]);
    expect((await client.post(`/v1/signature_requests/${id}/cancel`)).status).toBe(200);
    expect((await client.post(`/v1/signature_requests/${id}/delete_data`)).status).toBe(200);
    expect(app.blobs.objects.has(row.letter_object_key)).toBe(false);
  });
});
