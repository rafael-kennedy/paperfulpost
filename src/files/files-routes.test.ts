// File metadata (V3-6) is sealed under the file's own key, also in a saved
// idempotent response. delete_data drops that key, so the file then shows
// no metadata, and a replay of its create shows the file as it is now.
// Content that would cost pdfjs too long (V6-2) is refused at upload, and
// pdfjs reads only the analysis copy whose content was measured (V8-2).
// Font data pdfjs expands is charged or dropped from that copy (V9-1 to
// V9-4).
import { describe, expect, it } from 'vitest';
import { seedAccount, seedPriceList } from '@/seed/scenarios/scenario-builders';
import { startScenario } from '@/test-utils/scenario';
import { useTestApp } from '@/test-utils/setup-app';
import { createTestClient, errorCode, type TestClient } from '@/test-utils/test-client';
import { deflate } from 'pako';
import { makePDF, makePlainPDF, pdfBlob, type SyntheticPage, type SyntheticText } from '@/test-utils/make-documents';
import { makeNestedSubroutineCFF, makeOneFontPDF, makeRawPDF, type RawObject } from '@/test-utils/make-font-pdf';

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

const encodeLatin1 = (text: string): Uint8Array => Uint8Array.from(text, (character) => character.charCodeAt(0));
const DESCRIPTOR = '<< /Type /FontDescriptor /FontName /X /Flags 4 /FontBBox [0 0 1000 1000] /ItalicAngle 0 /Ascent 800 /Descent -200 /CapHeight 700 /StemV 80';
const TYPE0 = '<< /Type /Font /Subtype /Type0 /BaseFont /X /Encoding /Identity-H /DescendantFonts [6 0 R] >>';
const CID_TEXT = 'BT /F1 12 Tf 72 720 Td <0041> Tj ET';
const HELVETICA_TEXT = 'BT /F1 12 Tf 72 720 Td (hello) Tj ET';

function describeCIDFont(entries: string): string {
  return `<< /Type /Font /Subtype /CIDFontType2 /BaseFont /X /CIDSystemInfo << /Registry (Adobe) /Ordering (Identity) /Supplement 0 >> /FontDescriptor 7 0 R ${entries} >>`;
}

function makeToUnicodePDF(cmap: string): Uint8Array {
  return makeOneFontPDF('<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /ToUnicode 6 0 R >>', HELVETICA_TEXT, [{ dictionary: '/Filter /FlateDecode', data: deflate(cmap) }]);
}

// Five Type0 fonts in one page's resources, sharing one descendant whose
// /W gives 60,000 codes a width: pdfjs builds the table for each font.
function makeSharedWidthsPDF(): Uint8Array {
  const names = Array.from({ length: 5 }, (_, index) => `/F${String(index + 1)} ${String(8 + index)} 0 R`).join(' ');
  return makeRawPDF([
    '<< /Type /Catalog /Pages 2 0 R >>', '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
    `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font << ${names} >> >> /Contents 4 0 R >>`,
    { dictionary: '', data: encodeLatin1(CID_TEXT) }, 'null', describeCIDFont('/W [0 59999 500]'), `${DESCRIPTOR} >>`,
    ...Array.from({ length: 5 }, () => TYPE0),
  ]);
}

// A page naming five forms of 3.9 MB of vector drawing it never draws.
function makeUndrawnFormsPDF(): Uint8Array {
  const body = deflate('10 10 m 20 20 l S\n'.repeat(Math.floor(3_900_000 / 18)));
  const names = Array.from({ length: 5 }, (_, index) => `/Fm${String(index)} ${String(5 + index)} 0 R`).join(' ');
  const forms: RawObject[] = Array.from({ length: 5 }, () => ({ dictionary: '/Type /XObject /Subtype /Form /BBox [0 0 1 1] /Filter /FlateDecode', data: body }));
  return makeRawPDF([
    '<< /Type /Catalog /Pages 2 0 R >>', '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
    `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /XObject << ${names} >> >> /Contents 4 0 R >>`,
    { dictionary: '', data: encodeLatin1('BT ET') }, ...forms,
  ]);
}

// Zlib data of stored blocks, 500 of which hold "stream", a line feed and
// a zlib header, then 9 MB of empty blocks: inflated from each start to
// its end, it would cost the guard 500 passes over 9 MB (15 s).
function makeNestedStartsStream(): Uint8Array {
  const start = [...encodeLatin1('stream\n'), 0x78, 0x01];
  const blocks = Array.from({ length: 500 }, () => [0, start.length, 0, 0xff - start.length, 0xff, ...start]).flat();
  const zlibData = new Uint8Array(2 + blocks.length + 5 * 1_800_001);
  zlibData.set([0x78, 0x01, ...blocks]);
  for (let offset = 2 + blocks.length; offset < zlibData.length; offset += 5) zlibData.set([0, 0, 0, 0xff, 0xff], offset);
  zlibData[zlibData.length - 5] = 1;
  return zlibData;
}

const TRUETYPE_FONT = '<< /Type /Font /Subtype /TrueType /BaseFont /X /FirstChar 32 /LastChar 126 /FontDescriptor 6 0 R >>';

describe('font data caps', () => {
  it('refuse font tables, CMaps and streams past their caps quickly, and drop font programs so a costly one costs nothing', async () => {
    const context = startScenario(app, 93);
    await seedPriceList(context);
    const client = createTestClient(app, (await seedAccount(context)).testKey.raw);
    const refused = [
      // verify-09, V9-1: a /W range of 20,000,000 codes (1 KB), and a
      // ToUnicode range of 16,777,215, each seconds and gigabytes in pdfjs.
      makeOneFontPDF(TYPE0, CID_TEXT, [describeCIDFont('/W [0 20000000 500]'), `${DESCRIPTOR} >>`]),
      makeToUnicodePDF('begincmap 1 begincodespacerange <00000000> <FFFFFFFF> endcodespacerange 1 beginbfrange <00000000> <00FFFFFE> <0041> endbfrange endcmap'),
      // 300,000 codes in all from one shared /W of 60,000: charged per font.
      makeSharedWidthsPDF(),
      // V9-3: a font program of 70 MB of zeros after "stream" and a lone CR,
      // which the inflate guard did not see.
      makeOneFontPDF(TRUETYPE_FONT, HELVETICA_TEXT, [`${DESCRIPTOR} /FontFile2 7 0 R >>`, { dictionary: '/Filter /FlateDecode', data: deflate(new Uint8Array(70_000_000)), afterKeyword: '\r' }]),
      // A kept stream past 2 MiB once decoded: 3 MiB of spaces as a CMap.
      makeToUnicodePDF(' '.repeat(3 * 1024 * 1024)),
      // V9-4: 19.5 MB of forms no Do draws, past the 16 MiB build limit.
      makeUndrawnFormsPDF(),
      // Zlib starts nested in one stream: refused by the guard's input budget.
      makeOneFontPDF(TRUETYPE_FONT, HELVETICA_TEXT, [`${DESCRIPTOR} /FontFile2 7 0 R >>`, { dictionary: '/Filter /FlateDecode', data: makeNestedStartsStream() }]),
    ];
    for (const [index, pdf] of refused.entries()) {
      const started = performance.now();
      const response = await upload(client, pdf);
      expect([response.status, errorCode(response), performance.now() - started < 2_000], `refused ${String(index)}`).toEqual([400, 'pdf_unprocessable', true]);
    }

    // V9-2 and V9-1: a 5-glyph CFF program whose charstrings cost pdfjs
    // 8 s to validate, and a 32 MB /CIDToGIDMap (6 s). The copy drops
    // both, so the files are accepted and a request is created at once.
    const dropped = [
      makeOneFontPDF('<< /Type /Font /Subtype /Type1 /BaseFont /X /FirstChar 32 /LastChar 126 /FontDescriptor 6 0 R >>', HELVETICA_TEXT, [
        `${DESCRIPTOR} /FontFile3 7 0 R >>`, { dictionary: '/Subtype /Type1C /Filter /FlateDecode', data: deflate(makeNestedSubroutineCFF(5)) },
      ]),
      makeOneFontPDF(TYPE0, CID_TEXT, [
        describeCIDFont('/CIDToGIDMap 8 0 R'), `${DESCRIPTOR} /FontFile2 9 0 R >>`,
        { dictionary: '/Filter /FlateDecode', data: deflate(new Uint8Array(32_000_000).fill(1)) }, { dictionary: '', data: new Uint8Array(1_000) },
      ]),
    ];
    for (const [index, pdf] of dropped.entries()) {
      const started = performance.now();
      const uploaded = await upload(client, pdf);
      const request = await client.post('/v1/signature_requests', { json: { file: uploaded.body['id'], signer: { name: 'Test Signer' } } });
      expect([uploaded.status, request.status, performance.now() - started < 2_000], `dropped ${String(index)}`).toEqual([201, 201, true]);
    }
  }, 60_000);
});
