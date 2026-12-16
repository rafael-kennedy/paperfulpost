// File metadata (V3-6) is sealed under the file's own key, also in a saved
// idempotent response. delete_data drops that key, so the file then shows
// no metadata, and a replay of its create shows the file as it is now.
// Content that would cost pdfjs too long (V6-2) is refused at upload, and
// pdfjs reads only the analysis copy whose content was measured (V8-2).
import { describe, expect, it } from 'vitest';
import { seedAccount, seedPriceList } from '@/seed/scenarios/scenario-builders';
import { startScenario } from '@/test-utils/scenario';
import { useTestApp } from '@/test-utils/setup-app';
import { createTestClient, errorCode, type TestClient } from '@/test-utils/test-client';
import { makePDF, makePlainPDF, pdfBlob, type SyntheticPage, type SyntheticText } from '@/test-utils/make-documents';

const app = useTestApp();

describe('file metadata', () => {
  it('is returned and replayed while the file lives, and gone after delete_data', async () => {
    const context = startScenario(app, 91);
    await seedPriceList(context);
    const client = createTestClient(app, (await seedAccount(context)).testKey.raw);
    const pdf = makePlainPDF(1);
    const upload = () => {
      const form = new FormData();
      form.set('file', pdfBlob(pdf));
      form.set('metadata[batch]', 'onboarding-7');
      return { form, idempotencyKey: 'file-1' };
    };
    const created = await client.post('/v1/files', upload());
    expect([created.status, created.body['metadata']]).toEqual([201, { batch: 'onboarding-7' }]);
    const fileID = String(created.body['id']);
    expect(JSON.stringify(await app.sql('select f.metadata_sealed, i.response_sealed from files f, idempotency_keys i'))).not.toContain('onboarding-7');
    expect((await client.post('/v1/files', upload())).body).toEqual(created.body);

    const request = await client.post('/v1/signature_requests', { json: { file: fileID, signer: { name: 'Test Signer' } } });
    expect((await client.post(`/v1/signature_requests/${String(request.body['id'])}/cancel`)).status).toBe(200);
    expect((await client.post(`/v1/signature_requests/${String(request.body['id'])}/delete_data`)).status).toBe(200);

    const after = { ...created.body, deleted: true, metadata: {} };
    expect((await client.get(`/v1/files/${fileID}`)).body).toEqual(after);
    const replay = await client.post('/v1/files', upload());
    expect([replay.status, replay.body]).toEqual([201, after]);
  });
});

// Short runs, each at its own place on the page, as the verifier's probe.
function scatterRuns(count: number, text: string): SyntheticText[] {
  return Array.from({ length: count }, (_, index) => ({ text, x: (index * 7) % 600, y: 1 + ((index * 3) % 780), size: 1 }));
}

function appendText(pdf: Uint8Array, text: string): Uint8Array {
  return Uint8Array.from([...pdf, ...Array.from(text, (character) => character.charCodeAt(0))]);
}

async function upload(client: TestClient, pdf: Uint8Array) {
  const form = new FormData();
  form.set('file', pdfBlob(pdf));
  return client.post('/v1/files', { form });
}

describe('page content caps', () => {
  it('refuse a page of 300,000 runs and a form drawn 10,000 times, however spelled, quickly, accept a dense 30-page contract, and let pdfjs read only what was measured', async () => {
    const context = startScenario(app, 92);
    await seedPriceList(context);
    const client = createTestClient(app, (await seedAccount(context)).testKey.raw);
    // About 16 MB of content once inflated, under the upload cap compressed.
    const manyRuns = makePDF([{ texts: scatterRuns(300_000, 'ab') }], { compress: true });
    // 2.7 MB, under the byte cap: refused for its 61,000 strings.
    const manyStrings = makePDF([{ texts: scatterRuns(61_000, 'ab') }], { compress: true });
    const form = { texts: scatterRuns(1_000, 'ab'), draws: 10_000 };
    const manyDraws = makePDF([{ form }], { compress: true });
    // Spellings of "/Fm0 Do" that pdfjs draws but a name match misses
    // (verify-07, V7-1): a comment between name and operator, NUL as
    // whitespace, a #xx escape in the name, and the name and its Do in two
    // streams of a /Contents array.
    const hiddenDraws = [
      makePDF([{ form: { ...form, drawWith: '/Fm0%hidden\nDo\n' } }], { compress: true }),
      makePDF([{ form: { ...form, drawWith: '/Fm0\u0000Do\n' } }], { compress: true }),
      makePDF([{ form: { ...form, drawWith: '/F#6d0 Do\n' } }], { compress: true }),
      makePDF([{ form: { ...form, draws: 1_000, splitDraws: true } }]),
      // verify-08, V8-1: "<<" read as "<" and a hex string ending at the
      // ">" inside the dictionary's string, which hid the line's Do.
      makePDF([{ form: { ...form, draws: 2_000, drawWith: '<</A(>%)>>/Fm0 Do\n' } }], { compress: true }),
    ];
    for (const [index, pdf] of [manyRuns, manyStrings, manyDraws, ...hiddenDraws].entries()) {
      const started = performance.now();
      const refused = await upload(client, pdf);
      expect([refused.status, errorCode(refused), performance.now() - started < 2_000], `case ${String(index)}`).toEqual([400, 'pdf_unprocessable', true]);
    }
    expect(await app.sql('select id from files')).toEqual([]);

    // 30 pages of 62 lines of 90 characters, every glyph placed on its own:
    // the most verbose way a generator writes a dense contract.
    const line = (row: number): SyntheticText[] => Array.from({ length: 90 }, (_, column) => ({ text: 'e', x: 54 + column * 5.5, y: 740 - row * 11.5, size: 9 }));
    const page: SyntheticPage = { texts: Array.from({ length: 62 }, (_, row) => line(row)).flat() };
    expect((await upload(client, makePDF(Array.from({ length: 30 }, () => page), { compress: true }))).status).toBe(201);

    // verify-08, V8-2: the page's content stream (object 6) drawing the
    // form 2,000 times, redefined as empty after %%EOF without a new xref.
    // pdf-lib reads the later, empty definition and pdfjs the xref's heavy
    // one, which took pdfjs 12 s. Now pdfjs reads the analysis copy built
    // from pdf-lib's view, so the file is accepted and costs nothing.
    const shadowed = appendText(makePDF([{ form: { ...form, draws: 2_000 } }], { compress: true }), '6 0 obj\n<< /Length 0 >>\nstream\n\nendstream\nendobj\n');
    const started = performance.now();
    const uploaded = await upload(client, shadowed);
    const request = await client.post('/v1/signature_requests', { json: { file: uploaded.body['id'], signer: { name: 'Test Signer' } } });
    expect([uploaded.status, request.status, performance.now() - started < 2_000]).toEqual([201, 201, true]);
  }, 60_000);
});
