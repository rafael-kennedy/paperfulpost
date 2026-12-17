// File metadata (V3-6) is sealed under the file's own key, also in a saved
// idempotent response. delete_data drops that key, so the file then shows
// no metadata, and a replay of its create shows the file as it is now.
// Content that would cost pdfjs too long (V6-2) is refused at upload, and
// pdfjs reads only the analysis copy whose content was measured (V8-2).
// Font data pdfjs expands is charged or dropped from that copy (V9-1 to
// V9-4), and Flate data pako finds broken is refused (verify-09,
// Follow-up). Strings, Type3 glyph procedures, object streams and parsed
// objects are capped so that no accepted file costs a Worker's memory
// (the same Follow-up).
import { createHash } from 'node:crypto';
import { describe, expect, it, vi } from 'vitest';
import { seedAccount, seedPriceList } from '@/seed/scenarios/scenario-builders';
import { startScenario } from '@/test-utils/scenario';
import { MAX_TAIL_BYTES } from '@/pdf-worker/pdf-worker-contract';
import { useTestApp } from '@/test-utils/setup-app';
import { createTestClient, errorCode, type TestClient } from '@/test-utils/test-client';
import { deflate, Deflate } from 'pako';
import { makeHostilePDF, makePDF, makePlainPDF, pdfBlob, type SyntheticPage, type SyntheticText } from '@/test-utils/make-documents';
import { checkCPUBudget } from '@/test-utils/cpu-budget';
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

// Every read of a caller's PDF runs in the pdf Worker (Deviations, "PDF
// analysis in its own Worker"). When that Worker dies, passes its limits
// or its call is cut off, the API answers pdf_unprocessable, not a 5xx,
// and stores and charges nothing.
describe('pdf Worker failure', () => {
  it('yields pdf_unprocessable with nothing stored or charged, for an upload and for a create, and the next call works', async () => {
    const context = startScenario(app, 96);
    await seedPriceList(context);
    const client = createTestClient(app, (await seedAccount(context)).testKey.raw);
    const failures: Readonly<Record<string, (forward: () => Promise<Response>) => Promise<Response>>> = {
      // The binding's fetch throws when the isolate dies or passes its CPU
      // or memory limit.
      thrown: async () => Promise.reject(new TypeError('Worker exceeded resource limits')),
      aborted: async () => Promise.reject(new DOMException('The operation was aborted.', 'AbortError')),
      // The answer starts, then its connection is cut.
      cutOff: async (forward) => {
        const answer = await forward();
        const reader = answer.body?.getReader();
        const first = await reader?.read();
        return new Response(new ReadableStream<Uint8Array>({
          start: (controller) => {
            if (first !== undefined && !first.done) controller.enqueue(first.value.subarray(0, 8));
            controller.error(new DOMException('The operation was aborted.', 'AbortError'));
          },
        }), { status: 200, headers: { 'content-type': 'application/json' } });
      },
      // An uncoded error status, as from a crashed handler.
      failedStatus: async () => new Response('', { status: 503 }),
      // A true answer padded past the 1 MiB cap by one byte (V11-4).
      oversized: async (forward) => {
        const answer = JSON.stringify({ ...(await readAnswer(forward)), pad: '' });
        return jsonResponse(answer.replace('"pad":""', `"pad":"${'x'.repeat(MAX_ANSWER_BYTES + 1 - answer.length)}"`));
      },
      malformed: async () => jsonResponse('{"inspected":{}}'),
      unknownRefusal: async () => jsonResponse('{"error":"ERR_INTERNAL","param":"file"}', 400),
    };
    for (const [name, fail] of Object.entries(failures)) {
      app.setPDFInterceptor(async (_pathname, forward) => fail(forward));
      const uploaded = await upload(client, makePlainPDF(1));
      const form = new FormData();
      form.set('file', pdfBlob(makePlainPDF(1)));
      form.set('signer[name]', 'Test Signer');
      const created = await client.post('/v1/signature_requests', { form });
      for (const [index, response] of [uploaded, created].entries()) {
        expect([response.status, errorCode(response), response.body['error']], `${name} ${String(index)}`).toMatchObject([400, 'pdf_unprocessable', { param: 'file' }]);
      }
    }
    const counts = 'select (select count(*) from files)::int as files, (select count(*) from requests)::int as requests, (select count(*) from request_charges)::int as charges';
    expect([await app.sql(counts), app.blobs.objects.size]).toEqual([[{ files: 0, requests: 0, charges: 0 }], 0]);

    app.setPDFInterceptor(null);
    expect((await upload(client, makePlainPDF(1))).status).toBe(201);
  });
});

const MAX_ANSWER_BYTES = 1024 * 1024;
type Answer = Record<string, unknown> & { inspected: Record<string, unknown>; fields: Array<Record<string, unknown>> };

async function readAnswer(forward: () => Promise<Response>): Promise<Answer> {
  return (await forward()).json<Answer>();
}

function isJSON(response: Response): boolean {
  return response.headers.get('content-type')?.includes('application/json') === true;
}

function jsonResponse(body: string, status = 200): Response {
  return new Response(body, { status, headers: { 'content-type': 'application/json' } });
}

// The API trusts the pdf Worker's answer only as far as it must (verify-11).
describe('pdf Worker answers', () => {
  it('do not set the stored hash or size: the API computes both from the bytes it stores', async () => {
    const context = startScenario(app, 97);
    await seedPriceList(context);
    const client = createTestClient(app, (await seedAccount(context)).testKey.raw);
    app.setPDFInterceptor(async (_pathname, forward) => {
      // The stamp and the survey are not JSON answers; they are left alone.
      const forwarded = await forward();
      if (!isJSON(forwarded)) return forwarded;
      const answer = await forwarded.json<Answer>();
      return jsonResponse(JSON.stringify({ ...answer, inspected: { ...answer.inspected, sha256: 'f'.repeat(64), byteSize: 1 } }));
    });
    const pdf = makePlainPDF(1);
    expect((await upload(client, pdf)).status).toBe(201);
    const form = new FormData();
    form.set('file', pdfBlob(pdf));
    form.set('signer[name]', 'Test Signer');
    expect((await client.post('/v1/signature_requests', { form })).status).toBe(201);
    const truth = { sha256: createHash('sha256').update(pdf).digest('hex'), byte_size: pdf.length };
    expect(await app.sql('select sha256, byte_size from files')).toEqual([truth, truth]);
  });

  it('are refused as pdf_unprocessable, with nothing stored or charged, when a field is not what the document and the request allow', async () => {
    const context = startScenario(app, 98);
    await seedPriceList(context);
    const client = createTestClient(app, (await seedAccount(context)).testKey.raw);
    // Two pages; the answer is [tag on page 1, rect on page 1, rect on
    // page 2, anchor on page 2].
    const pdf = makePDF([
      { texts: [{ text: 'Synthetic agreement', x: 72, y: 720 }, { text: '{{sign}}', x: 100, y: 200 }] },
      { texts: [{ text: 'Signature:', x: 72, y: 300 }] },
    ]);
    const requested = {
      'signature_fields[0][page]': '1', 'signature_fields[0][x]': '300', 'signature_fields[0][y]': '100', 'signature_fields[0][width]': '120', 'signature_fields[0][height]': '30',
      'signature_fields[1][page]': '2', 'signature_fields[1][x]': '300', 'signature_fields[1][y]': '400', 'signature_fields[1][width]': '120', 'signature_fields[1][height]': '30',
      'signature_fields[2][anchor]': 'Signature:', 'signature_fields[2][label]': 'Signer',
    };
    const [tag, rect, , anchor] = [0, 1, 2, 3];
    const appended = { x: 72, y: 576, width: 288, height: 72, source: 'appended', kind: 'sign', label: null, anchorText: null, page: 3, tagBoxes: [] };
    type Rewrite = (fields: Answer['fields']) => Answer['fields'];
    const at = (index: number, change: Record<string, unknown>): Rewrite => (fields) => fields.map((field, position) => (position === index ? { ...field, ...change } : field));
    const cases: ReadonlyArray<{ readonly name: string; readonly pdf: Uint8Array; readonly requested: Readonly<Record<string, string>>; readonly rewrite: Rewrite }> = [
      { name: 'page past the count', pdf, requested, rewrite: at(tag, { page: 3 }) },
      { name: 'appended page not after the last', pdf: makePlainPDF(2), requested: {}, rewrite: at(0, { page: 2 }) },
      { name: 'appended field with fields requested', pdf, requested, rewrite: () => [appended] },
      { name: 'appended field beside another', pdf: makePlainPDF(2), requested: {}, rewrite: (fields) => [...fields, { ...appended, source: 'tag', page: 1 }] },
      { name: 'appended field moved or not a signature', pdf: makePlainPDF(2), requested: {}, rewrite: () => [{ ...appended, kind: 'date', x: 14_000, y: 14_000, page: 3 }] },
      { name: 'coordinate past 14,400', pdf, requested, rewrite: at(tag, { x: 14_401 }) },
      { name: 'label over 100 characters', pdf, requested, rewrite: at(tag, { label: 'L'.repeat(101) }) },
      { name: 'rect moved', pdf, requested, rewrite: at(rect, { x: 305 }) },
      { name: 'rect left out', pdf, requested, rewrite: (fields) => fields.filter((_field, index) => index !== rect) },
      { name: 'rects out of order', pdf, requested, rewrite: (fields) => [fields[0], fields[2], fields[1], fields[3]].filter((field) => field !== undefined) },
      { name: 'rect with an unrequested label', pdf, requested, rewrite: at(rect, { label: 'Witness' }) },
      { name: 'anchor text not requested', pdf, requested, rewrite: at(anchor, { anchorText: 'Initials:' }) },
      { name: 'anchor kind not requested', pdf, requested, rewrite: at(anchor, { kind: 'date' }) },
      { name: 'anchor label not requested', pdf, requested, rewrite: at(anchor, { label: 'Witness' }) },
      { name: 'anchor left out', pdf, requested, rewrite: (fields) => fields.filter((_field, index) => index !== anchor) },
      { name: 'tag boxes on a rect', pdf, requested, rewrite: (fields) => at(rect, { tagBoxes: fields[tag]?.['tagBoxes'] })(fields) },
    ];
    for (const { name, pdf: document, requested: fields, rewrite } of cases) {
      app.setPDFInterceptor(async (_pathname, forward) => {
        const forwarded = await forward();
        if (!isJSON(forwarded)) return forwarded;
        const answer = await forwarded.json<Answer>();
        return jsonResponse(JSON.stringify({ ...answer, fields: rewrite(answer.fields) }));
      });
      const form = new FormData();
      form.set('file', pdfBlob(document));
      form.set('signer[name]', 'Test Signer');
      for (const [key, value] of Object.entries(fields)) form.set(key, value);
      const created = await client.post('/v1/signature_requests', { form });
      expect([created.status, errorCode(created), created.body['error']], name).toMatchObject([400, 'pdf_unprocessable', { param: 'file' }]);
    }
    const counts = 'select (select count(*) from files)::int as files, (select count(*) from requests)::int as requests, (select count(*) from request_charges)::int as charges';
    expect([await app.sql(counts), app.blobs.objects.size]).toEqual([[{ files: 0, requests: 0, charges: 0 }], 0]);

    // The same request, its answer untouched, is accepted.
    app.setPDFInterceptor(null);
    const form = new FormData();
    form.set('file', pdfBlob(pdf));
    form.set('signer[name]', 'Test Signer');
    for (const [key, value] of Object.entries(requested)) form.set(key, value);
    const accepted = await client.post('/v1/signature_requests', { form });
    expect(accepted.status, JSON.stringify(accepted.body)).toBe(201);
    expect((accepted.body['signature_fields'] as Array<Record<string, unknown>>).map((field) => [field['source'], field['page']])).toEqual([['tag', 1], ['rect', 1], ['rect', 2], ['anchor', 2]]);
  });

  it('are refused as pdf_unprocessable, with nothing stored or charged, when the stamped PDF or tail is cut off, oversized, not a PDF or not 200', async () => {
    const context = startScenario(app, 99);
    await seedPriceList(context);
    const client = createTestClient(app, (await seedAccount(context)).testKey.raw);
    // A clean file is stamped by a tail (/skeleton/stamp), a file with a
    // script by the full rewrite (/stamp).
    const stamps = [
      { pdf: makePlainPDF(1), path: '/skeleton/stamp', type: 'application/x-pfp-tail', start: '\n', end: '%%EOF\n', cap: MAX_TAIL_BYTES },
      { pdf: await makeHostilePDF(), path: '/stamp', type: 'application/pdf', start: '%PDF-1.7\n', end: '', cap: 30 * 1024 * 1024 },
    ];
    for (const stamp of stamps) {
      const headers = { 'content-type': stamp.type };
      const cutOff = () => new Response(new ReadableStream({
        start: (controller) => {
          controller.enqueue(new TextEncoder().encode(stamp.start));
          controller.error(new TypeError('isolate ended'));
        },
      }), { headers });
      // One byte over the cap, and true to its first and last bytes.
      const oversized = new Uint8Array(stamp.cap + 1).fill(0x20);
      oversized.set(new TextEncoder().encode(stamp.start));
      oversized.set(new TextEncoder().encode(stamp.end), oversized.length - stamp.end.length);
      const answers: ReadonlyArray<readonly [string, () => Response]> = [
        ['cut off', cutOff],
        ['oversized', () => new Response(oversized, { headers })],
        ['not a PDF', () => new Response('<html>not a pdf</html>', { headers })],
        ['not labeled', () => new Response(`${stamp.start}${stamp.end}`, { headers: { 'content-type': 'text/html' } })],
        ['a 500', () => new Response(`${stamp.start}${stamp.end}`, { status: 500, headers })],
      ];
      for (const [name, answer] of answers) {
        app.setPDFInterceptor(async (pathname, forward) => (pathname === stamp.path ? answer() : forward()));
        const form = new FormData();
        form.set('file', pdfBlob(stamp.pdf));
        form.set('signer[name]', 'Test Signer');
        const created = await client.post('/v1/signature_requests', { form });
        expect([created.status, errorCode(created)], `${stamp.path} ${name}`).toEqual([400, 'pdf_unprocessable']);
      }
    }
    const counts = 'select (select count(*) from files)::int as files, (select count(*) from requests)::int as requests, (select count(*) from request_charges)::int as charges';
    expect([await app.sql(counts), app.blobs.objects.size]).toEqual([[{ files: 0, requests: 0, charges: 0 }], 0]);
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
      const started = process.cpuUsage();
      const refused = await upload(client, pdf);
      expect([refused.status, errorCode(refused), checkCPUBudget(started, 2)], `case ${String(index)}`).toEqual([400, 'pdf_unprocessable', true]);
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
    const started = process.cpuUsage();
    const uploaded = await upload(client, shadowed);
    const request = await client.post('/v1/signature_requests', { json: { file: uploaded.body['id'], signer: { name: 'Test Signer' } } });
    expect([uploaded.status, request.status, checkCPUBudget(started, 2)]).toEqual([201, 201, true]);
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

// Two Helvetica fonts drawn on one page, each with its own Flate ToUnicode
// CMap (verify-10, V10-2).
function makeTwoToUnicodePDF(cmap: string): Uint8Array {
  const compressed = deflate(cmap);
  return makeRawPDF([
    '<< /Type /Catalog /Pages 2 0 R >>', '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
    '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 5 0 R /F2 6 0 R >> >> /Contents 4 0 R >>',
    { dictionary: '', data: encodeLatin1('BT /F1 12 Tf 72 720 Td (A) Tj /F2 12 Tf (A) Tj ET') },
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /ToUnicode 7 0 R >>', '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /ToUnicode 8 0 R >>',
    { dictionary: '/Filter /FlateDecode', data: compressed }, { dictionary: '/Filter /FlateDecode', data: compressed },
  ]);
}

const CMAP_HEAD = 'begincmap 1 begincodespacerange <00> <FF> endcodespacerange';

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
      // A kept stream past 2 MiB once decoded: 3 MiB of spaces as a CMap.
      makeToUnicodePDF(' '.repeat(3 * 1024 * 1024)),
      // V9-4: 19.5 MB of forms no Do draws, past the 16 MiB build limit.
      makeUndrawnFormsPDF(),
    ];
    // CPU seconds on the reference machine (src/test-utils/cpu-budget.ts).
    // The undrawn forms cost about 1.3 s; their alarm is the build limit.
    const budgets = [2, 2, 2, 2, 4];
    for (const [index, pdf] of refused.entries()) {
      const started = process.cpuUsage();
      const response = await upload(client, pdf);
      expect([response.status, errorCode(response), checkCPUBudget(started, budgets[index] ?? 0)], `refused ${String(index)}`).toEqual([400, 'pdf_unprocessable', true]);
    }

    // Font programs that cost the inflate guard: V9-3, 70 MB of zeros after
    // "stream" and a lone CR, and zlib starts nested in one stream. The
    // survey skips font programs as they pass and the skeleton drops them
    // (plan 0002, Revision: streaming upload and incremental stamping), so
    // nothing of ours inflates them and the files are accepted at once.
    const skipped = [
      makeOneFontPDF(TRUETYPE_FONT, HELVETICA_TEXT, [`${DESCRIPTOR} /FontFile2 7 0 R >>`, { dictionary: '/Filter /FlateDecode', data: deflate(new Uint8Array(70_000_000)), afterKeyword: '\r' }]),
      makeOneFontPDF(TRUETYPE_FONT, HELVETICA_TEXT, [`${DESCRIPTOR} /FontFile2 7 0 R >>`, { dictionary: '/Filter /FlateDecode', data: makeNestedStartsStream() }]),
    ];
    for (const [index, pdf] of skipped.entries()) {
      const started = process.cpuUsage();
      const response = await upload(client, pdf);
      expect([response.status, checkCPUBudget(started, 2)], `skipped ${String(index)}`).toEqual([201, true]);
    }

    // verify-10, V10-2: CMaps of 2 MiB each whose rewrite held strings and
    // arrays uncapped (5 KB files, 180 to 340 MB above baseline, accepted):
    // a bfchar destination of one 2 MiB literal string, and a one-code
    // bfrange followed by 700,000 empty strings.
    const heavyCMaps = [
      () => makeTwoToUnicodePDF(`${CMAP_HEAD} 1 beginbfchar <41> (${'a'.repeat(2 * 1024 * 1024 - 200)}) endbfchar endcmap`),
      () => makeTwoToUnicodePDF(`${CMAP_HEAD} 1 beginbfrange <41> <41> [${'()'.repeat(700_000)}] endbfrange endcmap`),
    ];
    for (const [index, makeFile] of heavyCMaps.entries()) {
      const pdf = makeFile();
      const peakBefore = process.resourceUsage().maxRSS;
      const started = process.cpuUsage();
      const response = await upload(client, pdf);
      const grewKB = process.resourceUsage().maxRSS - peakBefore;
      expect([response.status, errorCode(response), checkCPUBudget(started, 1), grewKB < 80 * 1024], `heavy CMap ${String(index)}`).toEqual([400, 'pdf_unprocessable', true, true]);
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
      const started = process.cpuUsage();
      const uploaded = await upload(client, pdf);
      const request = await client.post('/v1/signature_requests', { json: { file: uploaded.body['id'], signer: { name: 'Test Signer' } } });
      expect([uploaded.status, request.status, checkCPUBudget(started, 2)], `dropped ${String(index)}`).toEqual([201, 201, true]);
    }
  }, 60_000);
});

// One fixed-Huffman deflate block that copies 258 bytes from distance 1,
// copies times, before any output exists. pako stops at once ("invalid
// distance too far back"); pdf-lib's inflater reads the missing bytes as
// zeros and decodes the whole block, 258 bytes for each 13 bits.
function makeBackReferenceZlib(copies: number): Uint8Array {
  const zlibData = new Uint8Array(3 + Math.ceil((3 + 13 * copies + 7) / 8));
  zlibData.set([0x78, 0x01]);
  let offset = 2;
  // BFINAL 1 and BTYPE 01 (fixed codes), written lowest bit first.
  let bits = 0b011;
  let count = 3;
  const put = (value: number, width: number): void => {
    bits |= value << count;
    for (count += width; count >= 8; count -= 8, bits >>>= 8) zlibData[offset++] = bits & 0xff;
  };
  // Length code 285 (258 bytes) is 11000101, sent first bit first; then
  // distance code 0 in five bits.
  for (let index = 0; index < copies; index += 1) put(0b10100011, 13);
  put(0, 7);
  zlibData[offset++] = bits & 0xff;
  return zlibData.subarray(0, offset);
}

// A zlib header with window size 2^16 (CINFO 8), past the 2^15 that
// RFC 1950 allows, and a valid check value.
function withWideWindow(zlibData: Uint8Array): Uint8Array {
  const changed = zlibData.slice();
  changed.set([0x88, 0x1c]);
  return changed;
}

const toHexData = (bytes: Uint8Array): Uint8Array => encodeLatin1(`${Array.from(bytes, (byte) => byte.toString(16).padStart(2, '0')).join('')}>`);

function makeOneStreamPDF(stream: RawObject): Uint8Array {
  return makeRawPDF(['<< /Type /Catalog /Pages 2 0 R >>', '<< /Type /Pages /Kids [3 0 R] /Count 1 >>', '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Contents 4 0 R >>', stream]);
}

const OBJECT_STREAM = '/Type /ObjStm /N 1 /First 4';

// Zlib data of megabytes zero bytes, deflated a megabyte at a time.
function deflateZeros(megabytes: number): Uint8Array {
  const deflater = new Deflate();
  const chunk = new Uint8Array(1024 * 1024);
  for (let index = 0; index < megabytes; index += 1) deflater.push(chunk, index === megabytes - 1);
  return deflater.result;
}

describe('strict Flate', () => {
  it('refuses Flate data pako finds broken, and never lets pdf-lib inflate a stream unmeasured, quickly and in little memory', async () => {
    const context = startScenario(app, 94);
    await seedPriceList(context);
    const client = createTestClient(app, (await seedAccount(context)).testKey.raw);
    // Built one at a time, so no file's construction raises the memory
    // peak another is measured against.
    const zeros = deflateZeros(500);
    const refused = [
      // A content stream of the back-reference shape (4 MB): 645 MB from
      // pdf-lib's inflater before the page cap saw it (2 s, 1.6 GB).
      () => makeOneStreamPDF({ dictionary: '/Filter /FlateDecode', data: makeBackReferenceZlib(2_500_000) }),
      // An object stream of it (9.75 MB), which pdf-lib inflates while it
      // parses: 1.5 GB (7.5 s, 2.6 GB), then accepted.
      () => makeOneStreamPDF({ dictionary: `${OBJECT_STREAM} /Filter /FlateDecode`, data: makeBackReferenceZlib(6_000_000) }),
      // The same content behind ASCIIHex, which the guard cannot inflate.
      () => makeOneStreamPDF({ dictionary: '/Filter [/ASCIIHexDecode /FlateDecode]', data: toHexData(makeBackReferenceZlib(2_500_000)) }),
      // A valid object stream of 500 MiB of zeros behind ASCIIHex (1 MB):
      // inflated by pdf-lib while it parsed, then accepted.
      () => makeOneStreamPDF({ dictionary: `${OBJECT_STREAM} /Filter [/ASCIIHexDecode /FlateDecode]`, data: toHexData(zeros) }),
      // The same zeros as plain Flate with a header declaring a 64 KiB
      // window, which pako refuses at once and pdf-lib ignores.
      () => makeOneStreamPDF({ dictionary: `${OBJECT_STREAM} /Filter /FlateDecode`, data: withWideWindow(zeros) }),
    ];
    for (const [index, makeFile] of refused.entries()) {
      const pdf = makeFile();
      const peakBefore = process.resourceUsage().maxRSS;
      const started = process.cpuUsage();
      const response = await upload(client, pdf);
      const grewKB = process.resourceUsage().maxRSS - peakBefore;
      expect([response.status, errorCode(response), checkCPUBudget(started, 1), grewKB < 200 * 1024], `refused ${String(index)}`).toEqual([400, 'pdf_unprocessable', true, true]);
    }

    // Data that decodes cleanly to its end stays accepted: a checksum
    // mismatch after the last block, and a body cut off before its checksum.
    const content = deflate(HELVETICA_TEXT);
    const badChecksum = content.slice();
    badChecksum[badChecksum.length - 1] = (badChecksum.at(-1) ?? 0) ^ 0xff;
    for (const [index, data] of [badChecksum, content.subarray(0, content.length - 4)].entries()) {
      const response = await upload(client, makeRawPDF([
        '<< /Type /Catalog /Pages 2 0 R >>', '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
        '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 5 0 R >> >> /Contents 4 0 R >>',
        { dictionary: '/Filter /FlateDecode', data }, '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>',
      ]));
      expect(response.status, `accepted ${String(index)}`).toBe(201);
    }
  }, 60_000);
});

const HELVETICA = '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>';

// One page for each content stream, all with Helvetica as /F1 (object 3).
function makeTextPagesPDF(contents: readonly string[]): Uint8Array {
  const kids = contents.map((_, index) => `${String(4 + 2 * index)} 0 R`).join(' ');
  return makeRawPDF([
    '<< /Type /Catalog /Pages 2 0 R >>', `<< /Type /Pages /Kids [${kids}] /Count ${String(contents.length)} >>`, HELVETICA,
    ...contents.flatMap((content, index): RawObject[] => [
      `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 3 0 R >> >> /Contents ${String(5 + 2 * index)} 0 R >>`,
      { dictionary: '/Filter /FlateDecode', data: deflate(content) },
    ]),
  ]);
}

// Text shown as strings of stringBytes each, count of them, in one BT.
const showStrings = (count: number, stringBytes: number): string => `BT /F1 12 Tf 30 Tc 72 720 Td ${`(${'a'.repeat(stringBytes)}) Tj `.repeat(count)}ET`;

// A Type3 font (/F1) whose glyphs a, b, c draw the given procedures.
function makeType3PDF(procedures: readonly Uint8Array[]): Uint8Array {
  const names = procedures.map((_, index) => `/g${String(index)} ${String(6 + index)} 0 R`).join(' ');
  const glyphs = procedures.map((_, index) => `/g${String(index)}`).join(' ');
  const font = `<< /Type /Font /Subtype /Type3 /FontBBox [0 0 1000 1000] /FontMatrix [0.001 0 0 0.001 0 0] /CharProcs << ${names} >> /Encoding << /Differences [97 ${glyphs}] >> /FirstChar 97 /LastChar ${String(96 + procedures.length)} /Widths [${procedures.map(() => '500').join(' ')}] >>`;
  return makeOneFontPDF(font, 'BT /F1 12 Tf 72 720 Td (abc) Tj ET', procedures.map((procedure) => ({ dictionary: '/Filter /FlateDecode', data: procedure })));
}

const drawPath = (bytes: number): string => '10 10 m 20 20 l 30 30 l 1 2 3 4 re\n'.repeat(Math.floor(bytes / 35));

// An object stream holding Helvetica (object 5) after megabytes of zero
// bytes, which pdf-lib skips as whitespace.
function makePaddedObjectStreamPDF(megabytes: number): Uint8Array {
  const deflater = new Deflate();
  deflater.push(encodeLatin1('5 0 '));
  const padding = new Uint8Array(1024 * 1024);
  for (let index = 0; index < megabytes; index += 1) deflater.push(padding, false);
  deflater.push(encodeLatin1(HELVETICA), true);
  return makeOneFontPDF('null', HELVETICA_TEXT, [{ dictionary: `${OBJECT_STREAM} /Filter /FlateDecode`, data: deflater.result }]);
}

// verify-10, V10-1: an object stream whose offsets make pdf-lib parse one
// array of numbers many times, each copy kept under its own object number.
// Shape (a): count object numbers all at offset 0, where one array sits.
// Shape (b): offsets 0, 1, 2 and on into a run of opening brackets around
// the numbers, so each object is the nested array from its own bracket.
function makeRepeatedOffsetsPDF(shape: 'same' | 'nested', count: number, numbers: number): Uint8Array {
  const pairs = Array.from({ length: count }, (_, index) => `${String(10 + index)} ${String(shape === 'same' ? 0 : index)}`).join(' ');
  const object = shape === 'same' ? `[${'0 '.repeat(numbers)}]` : `${'['.repeat(count)}${'0 '.repeat(numbers)}${']'.repeat(count)}`;
  const dictionary = `/Type /ObjStm /N ${String(count)} /First ${String(pairs.length + 1)}`;
  const body = encodeLatin1(`${pairs}\n${object}`);
  return makeOneFontPDF(HELVETICA, HELVETICA_TEXT, [shape === 'same' ? { dictionary, data: body } : { dictionary: `${dictionary} /Filter /FlateDecode`, data: deflate(body) }]);
}

// Object streams of 4 MiB of spaces each, /N 0: within the per-stream cap
// and, for up to 49 of them, the guard's total (verify-10, V10-3).
function makeManyObjectStreamsPDF(count: number): Uint8Array {
  const spaces = deflate(new Uint8Array(4 * 1024 * 1024).fill(0x20));
  return makeOneFontPDF(HELVETICA, HELVETICA_TEXT, Array.from({ length: count }, () => ({ dictionary: '/Type /ObjStm /N 0 /First 0 /Filter /FlateDecode', data: spaces })));
}

// matplotlib's Type3 output: hundreds of small Flate streams, one a glyph.
// Drawing of numbers from a fixed sequence, so each deflates to about 1 KB.
function makeManyGlyphsPDF(glyphs: number): Uint8Array {
  let seed = 7;
  const nextCoordinate = (): number => (seed = (seed * 1_103_515_245 + 12_345) % 2_147_483_648) % 1000;
  return makeType3PDF(Array.from({ length: glyphs }, () => deflate(`500 0 0 0 500 700 d1 ${Array.from({ length: 300 }, () => `${String(nextCoordinate())} ${String(nextCoordinate())} l`).join(' ')} f`)));
}

describe('memory caps', () => {
  it('refuse strings, glyph procedures, object streams and objects past their caps quickly and in little memory, and accept many small streams', async () => {
    const context = startScenario(app, 95);
    await seedPriceList(context);
    const client = createTestClient(app, (await seedAccount(context)).testKey.raw);
    const glyph = deflate(drawPath(3_900_000));
    const quarter = deflate(drawPath(750_000));
    // Built one at a time, so no file's construction raises the memory
    // peak another is measured against.
    const refused = [
      // verify-09, Follow-up: 4 pages of one 4 MB string each, 455 to 540
      // MB above baseline in pdfjs and the layout, then accepted.
      () => makeTextPagesPDF(Array.from({ length: 4 }, () => showStrings(1, 4_000_000))),
      // One string of 64 KiB and one byte, past the string cap.
      () => makeTextPagesPDF([showStrings(1, 64 * 1024 + 1)]),
      // A page of five 60,000-byte strings, past the page's 256 KiB.
      () => makeTextPagesPDF([showStrings(5, 60_000)]),
      // Five pages of four such strings, each page under its cap, past the
      // document's 1 MiB.
      () => makeTextPagesPDF(Array.from({ length: 5 }, () => showStrings(4, 60_000))),
      // Three glyph procedures of 3.9 MB (215 to 275 MB above baseline),
      // and three of 0.75 MB, past the 2 MiB cap.
      () => makeType3PDF([glyph, glyph, glyph]),
      () => makeType3PDF([quarter, quarter, quarter]),
      // An object stream of 60 MB (123 MB above baseline), and of 5 MB,
      // past the 4 MiB cap.
      () => makePaddedObjectStreamPDF(60),
      () => makePaddedObjectStreamPDF(5),
      // 4.9 million numbers in one array (9.8 MB, 280 MB above baseline in
      // pdf-lib), and 600,000 in an object stream: past 500,000 objects.
      () => makeOneFontPDF(HELVETICA, HELVETICA_TEXT, [`[${'0 '.repeat(4_900_000)}]`]),
      () => makeOneFontPDF('null', HELVETICA_TEXT, [{ dictionary: `${OBJECT_STREAM} /Filter /FlateDecode`, data: deflate(`5 0 [${'0 '.repeat(600_000)}]`) }]),
      // verify-10, V10-1: 100 object numbers onto one array of 200,000
      // numbers, and the same as 100 nested arrays behind Flate (1 GB
      // above baseline and 5.6 s each, accepted).
      () => makeRepeatedOffsetsPDF('same', 100, 200_000),
      () => makeRepeatedOffsetsPDF('nested', 100, 200_000),
      // V10-3: six object streams of 4 MiB, past 16 MiB in all (49 of
      // them took 3.6 s, accepted).
      () => makeManyObjectStreamsPDF(6),
    ];
    // CPU seconds on the reference machine (src/test-utils/cpu-budget.ts).
    // The numbers cost up to 1 s to parse up to their cap; their alarm is
    // the memory bound.
    const budgets = [1, 1, 1, 1, 1, 1, 1, 1, 3, 3, 1.5, 1.5, 1];
    for (const [index, makeFile] of refused.entries()) {
      const pdf = makeFile();
      const peakBefore = process.resourceUsage().maxRSS;
      const started = process.cpuUsage();
      const response = await upload(client, pdf);
      const grewKB = process.resourceUsage().maxRSS - peakBefore;
      expect([response.status, errorCode(response), checkCPUBudget(started, budgets[index] ?? 0), grewKB < 80 * 1024], `refused ${String(index)}`).toEqual([400, 'pdf_unprocessable', true, true]);
    }

    // 400 glyph procedures, each its own Flate stream: the inflate guard
    // read from each stream's start to the end of the file and refused
    // such a file for its input budget.
    const uploaded = await upload(client, makeManyGlyphsPDF(400));
    const request = await client.post('/v1/signature_requests', { json: { file: uploaded.body['id'], signer: { name: 'Test Signer' } } });
    expect([uploaded.status, request.status]).toEqual([201, 201]);
  }, 60_000);
});

// Plan 0002, Revision: streaming upload and incremental stamping. Uploads
// stream through the pipeline; a file only the full rewrite can stamp is
// taken up to 15 MB.
const SCRIPT = '<< /S /JavaScript /JS (synthetic-script) >>';
const grayImage = (bytes: number): RawObject => ({ dictionary: '/Type /XObject /Subtype /Image /Width 1 /Height 1 /BitsPerComponent 8 /ColorSpace /DeviceGray', data: new Uint8Array(bytes) });
const BOUNDARY = 'synthetic-boundary';
const latin1 = new TextDecoder('latin1');

// Parts sent one by one, as a body arrives.
function chunked(parts: readonly Uint8Array[]): ReadableStream<Uint8Array> {
  let next = 0;
  return new ReadableStream<Uint8Array>({
    pull: (controller) => {
      const part = parts[next];
      next += 1;
      if (part === undefined) controller.close();
      else controller.enqueue(part);
    },
  });
}

async function postMultipart(rawKey: string, body: ReadableStream<Uint8Array>): Promise<Response> {
  const init: RequestInit & { duplex: 'half' } = {
    method: 'POST', body, duplex: 'half', headers: { authorization: `Bearer ${rawKey}`, 'content-type': `multipart/form-data; boundary=${BOUNDARY}` },
  };
  return app.api.request('https://api.paperfulpost.test/v1/files', init);
}

const filesState = 'select (select count(*) from files)::int as files, (select count(*) from files where skeleton_object_key is not null)::int as skeletons';

describe('streaming upload', () => {
  it('takes a clean 16 MB file incrementally, a 2 MB file with a script through the rewrite, and refuses a 16 MB one with nothing stored', async () => {
    const context = startScenario(app, 94);
    await seedPriceList(context);
    const client = createTestClient(app, (await seedAccount(context)).testKey.raw);
    const scripted = makeOneFontPDF(HELVETICA, HELVETICA_TEXT, [SCRIPT, grayImage(16 * 1024 * 1024)]);
    const refused = await upload(client, scripted);
    expect([refused.status, errorCode(refused), refused.body['error']]).toMatchObject([400, 'pdf_rewrite_too_large', { param: 'file' }]);
    expect([await app.sql(filesState), app.blobs.objects.size]).toEqual([[{ files: 0, skeletons: 0 }], 0]);

    const small = makeOneFontPDF(HELVETICA, HELVETICA_TEXT, [SCRIPT, grayImage(2 * 1024 * 1024)]);
    const large = makeOneFontPDF(HELVETICA, HELVETICA_TEXT, [grayImage(16 * 1024 * 1024)]);
    for (const pdf of [small, large]) expect((await upload(client, pdf)).status).toBe(201);
    // The large file also has its skeleton stored; both hashes are the API's own.
    expect([await app.sql(filesState), app.blobs.objects.size]).toEqual([[{ files: 2, skeletons: 1 }], 3]);
    const truths = [small, large].map((pdf) => ({ sha256: createHash('sha256').update(pdf).digest('hex'), byte_size: pdf.length }));
    expect(await app.sql('select sha256, byte_size from files order by byte_size')).toEqual(truths);
  });

  it('checks fields sent after the file, and removes the stored upload when they are refused', async () => {
    const context = startScenario(app, 100);
    await seedPriceList(context);
    const client = createTestClient(app, (await seedAccount(context)).testKey.raw);
    const form = new FormData();
    form.set('file', pdfBlob(makePlainPDF(1)));
    form.set('signer[name]', '');
    const refused = await client.post('/v1/signature_requests', { form });
    expect(refused.status).toBe(400);
    expect([await app.sql(filesState), app.blobs.objects.size]).toEqual([[{ files: 0, skeletons: 0 }], 0]);
    form.set('signer[name]', 'Test Signer');
    expect((await client.post('/v1/signature_requests', { form })).status).toBe(201);
  });

  // verify-21, V21-5: every refusal after the file part was stored.
  it('removes the stored upload when the body after the file part is refused', async () => {
    const context = startScenario(app, 102);
    await seedPriceList(context);
    const account = await seedAccount(context);
    const pdf = latin1.decode(makePlainPDF(1));
    const filePart = `--${BOUNDARY}\r\ncontent-disposition: form-data; name="file"; filename="document.pdf"\r\ncontent-type: application/pdf\r\n\r\n${pdf}\r\n`;
    const field = (name: string, value: string) => `--${BOUNDARY}\r\ncontent-disposition: form-data; name="${name}"\r\n\r\n${value}\r\n`;
    const bodies = {
      secondFile: `${filePart}${filePart}--${BOUNDARY}--\r\n`,
      noClosingBoundary: `${filePart}${field('purpose', 'synthetic')}`,
      oversizeField: `${filePart}${field('purpose', 'x'.repeat(300 * 1024))}--${BOUNDARY}--\r\n`,
      noDisposition: `${filePart}--${BOUNDARY}\r\ncontent-type: text/plain\r\n\r\nsynthetic\r\n--${BOUNDARY}--\r\n`,
    };
    const outcomes: Record<string, unknown> = {};
    for (const [name, body] of Object.entries(bodies)) {
      const response = await postMultipart(account.testKey.raw, chunked([encodeLatin1(body)]));
      outcomes[name] = [response.status, app.blobs.objects.size];
    }
    expect(outcomes).toEqual({ secondFile: [400, 0], noClosingBoundary: [400, 0], oversizeField: [400, 0], noDisposition: [400, 0] });
    expect(await app.sql(filesState)).toEqual([{ files: 0, skeletons: 0 }]);
  });

  // verify-21, V21-4: the multipart reader copies each byte about once,
  // whatever the chunk sizes the caller sends.
  it('reads a 200 KB field sent a byte at a time quickly', async () => {
    const context = startScenario(app, 104);
    await seedPriceList(context);
    const account = await seedAccount(context);
    const field = encodeLatin1(`--${BOUNDARY}\r\ncontent-disposition: form-data; name="purpose"\r\n\r\n${' '.repeat(200 * 1024)}document\r\n`);
    const filePart = encodeLatin1(`--${BOUNDARY}\r\ncontent-disposition: form-data; name="file"; filename="document.pdf"\r\ncontent-type: application/pdf\r\n\r\n${latin1.decode(makePlainPDF(1))}\r\n--${BOUNDARY}--\r\n`);
    const started = process.cpuUsage();
    const response = await postMultipart(account.testKey.raw, chunked([...Array.from(field, (byte) => Uint8Array.of(byte)), filePart]));
    expect([response.status, checkCPUBudget(started, 1.5)]).toEqual([400, true]);
  });

  // verify-21, V21-6 (A1): the API's own size cap, not only the pdf
  // Worker's, refuses an upload past 100 MB.
  it('refuses an upload past 100 MB by its own count, whatever the pdf Worker reads', async () => {
    const context = startScenario(app, 103);
    await seedPriceList(context);
    const account = await seedAccount(context);
    // A pdf Worker that reads everything it is sent and then fails.
    app.setPDFInterceptor(async (pathname, forward, request) => {
      if (pathname !== '/survey') return forward();
      const reader = request.body?.getReader();
      for (let next = await reader?.read(); next !== undefined && !next.done; next = await reader?.read());
      return new Response('', { status: 503 });
    });
    const zeros = new Uint8Array(64 * 1024);
    const head = encodeLatin1(`--${BOUNDARY}\r\ncontent-disposition: form-data; name="file"; filename="document.pdf"\r\ncontent-type: application/pdf\r\n\r\n%PDF-1.4\n`);
    const parts = [head, ...Array.from({ length: Math.ceil((100 * 1024 * 1024) / zeros.length) + 16 }, () => zeros), encodeLatin1(`\r\n--${BOUNDARY}--\r\n`)];
    const response = await postMultipart(account.testKey.raw, chunked(parts));
    app.setPDFInterceptor(null);
    expect([response.status, await response.json(), app.blobs.objects.size]).toMatchObject([400, { error: { code: 'file_too_large' } }, 0]);
  }, 60_000);

  // A breakage alarm: an upload buffered whole again anywhere on its way
  // stores its first sealed bytes only after the last byte has arrived.
  it('seals and stores a 40 MB upload while it is still arriving', async () => {
    const context = startScenario(app, 101);
    await seedPriceList(context);
    const account = await seedAccount(context);
    const pdf = makeOneFontPDF(HELVETICA, HELVETICA_TEXT, [grayImage(40 * 1024 * 1024)]);
    const events: string[] = [];
    const putStream = app.blobs.putStream;
    const spy = vi.spyOn(app.blobs, 'putStream').mockImplementation(async (key, stream, contentType) => {
      const reader = stream.getReader();
      let first = true;
      const watched = new ReadableStream<Uint8Array>({
        pull: async (controller) => {
          const next = await reader.read();
          if (next.done) {
            controller.close();
            return;
          }
          if (first) events.push(`stored ${key.endsWith('/skeleton') ? 'skeleton' : 'original'}`);
          first = false;
          controller.enqueue(next.value);
        },
      });
      return putStream(key, watched, contentType);
    });
    const boundary = 'synthetic-boundary';
    const parts = [encodeLatin1(`--${boundary}\r\ncontent-disposition: form-data; name="file"; filename="document.pdf"\r\ncontent-type: application/pdf\r\n\r\n`), pdf, encodeLatin1(`\r\n--${boundary}--\r\n`)];
    let part = 0;
    let at = 0;
    const body = new ReadableStream<Uint8Array>({
      pull: (controller) => {
        const current = parts[part];
        if (current === undefined) {
          events.push('body ended');
          controller.close();
          return;
        }
        controller.enqueue(current.slice(at, at + 64 * 1024));
        at += 64 * 1024;
        if (at >= current.length) [part, at] = [part + 1, 0];
      },
    });
    const init: RequestInit & { duplex: 'half' } = {
      method: 'POST', body, duplex: 'half', headers: { authorization: `Bearer ${account.testKey.raw}`, 'content-type': `multipart/form-data; boundary=${boundary}` },
    };
    const response = await app.api.request('https://api.paperfulpost.test/v1/files', init);
    spy.mockRestore();
    expect(response.status).toBe(201);
    expect(events).toEqual(['stored original', 'body ended', 'stored skeleton']);
  }, 60_000);

  // verify-24, V24-6: the regrouping where it is wired in. A body that
  // arrives 1 KB at a time reaches the fan-out's consumers (here the
  // vault's seal of the original) in 64 KB chunks.
  it('hands an upload that arrives in small chunks to the survey and the vault in 64 KB chunks', async () => {
    const context = startScenario(app, 102);
    await seedPriceList(context);
    const account = await seedAccount(context);
    const pdf = makeOneFontPDF(HELVETICA, HELVETICA_TEXT, [grayImage(1024 * 1024)]);
    const sizes: number[] = [];
    const sealDocument = app.vault.sealDocument;
    const spy = vi.spyOn(app.vault, 'sealDocument').mockImplementation(async (sealing, document) => {
      if (sealing.document.kind !== 'original') return sealDocument(sealing, document);
      return sealDocument(sealing, document.pipeThrough(new TransformStream<Uint8Array, Uint8Array>({
        transform: (chunk, controller) => {
          sizes.push(chunk.length);
          controller.enqueue(chunk);
        },
      })));
    });
    const boundary = 'synthetic-boundary';
    const whole = new Uint8Array([...encodeLatin1(`--${boundary}\r\ncontent-disposition: form-data; name="file"; filename="document.pdf"\r\ncontent-type: application/pdf\r\n\r\n`), ...pdf, ...encodeLatin1(`\r\n--${boundary}--\r\n`)]);
    let at = 0;
    const body = new ReadableStream<Uint8Array>({
      pull: (controller) => {
        if (at >= whole.length) controller.close();
        else controller.enqueue(whole.slice(at, (at += 1024)));
      },
    });
    const init: RequestInit & { duplex: 'half' } = {
      method: 'POST', body, duplex: 'half', headers: { authorization: `Bearer ${account.testKey.raw}`, 'content-type': `multipart/form-data; boundary=${boundary}` },
    };
    const response = await app.api.request('https://api.paperfulpost.test/v1/files', init);
    spy.mockRestore();
    expect(response.status).toBe(201);
    expect([sizes.slice(0, -1).every((size) => size === 64 * 1024), sizes.reduce((sum, size) => sum + size, 0)]).toEqual([true, pdf.length]);
  }, 60_000);
});
