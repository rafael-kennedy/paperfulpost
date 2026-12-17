// Signature field alarms (plan 0002, unit 2b and Tests, PDFs): a field in
// the wrong place is a wrong outcome, and a field that cannot be placed
// must cost nothing. Expected rectangles are worked out by hand from the
// synthetic page: Helvetica 12 "{{sign}}" is 38.04 points wide, and a
// glyph box runs from 0.25 of the size below the baseline to the size
// above it.
import { describe, expect, it } from 'vitest';
import { seedAccount, seedPriceList } from '@/seed/scenarios/scenario-builders';
import { startScenario } from '@/test-utils/scenario';
import { useTestApp } from '@/test-utils/setup-app';
import { createTestClient, errorCode, type TestClient } from '@/test-utils/test-client';
import { checkCPUBudget } from '@/test-utils/cpu-budget';
import { inspectPDF } from '@/pdf-worker/inspect-pdf';
import { readPDFLayout } from '@/pdf-worker/read-pdf-layout';
import { resolveSignatureFields } from '@/pdf-worker/resolve-signature-fields';
import { makePDF, makePlainPDF, pdfBlob, type SyntheticPage, type SyntheticText } from '@/test-utils/make-documents';
import { makeFontPDF } from '@/test-utils/make-font-pdf';

const app = useTestApp();

async function arrange(seed: number): Promise<TestClient> {
  const context = startScenario(app, seed);
  await seedPriceList(context);
  const account = await seedAccount(context);
  return createTestClient(app, account.testKey.raw);
}

async function create(client: TestClient, pdf: Uint8Array, fields: Readonly<Record<string, string>> = {}) {
  const form = new FormData();
  form.set('file', pdfBlob(pdf));
  form.set('signer[name]', 'Test Signer');
  for (const [key, value] of Object.entries(fields)) form.set(key, value);
  return client.post('/v1/signature_requests', { form });
}

function fieldsOf(response: { status: number; body: Record<string, unknown> }): unknown {
  expect(response.status, JSON.stringify(response.body)).toBe(201);
  return response.body['signature_fields'];
}

const field = (values: Record<string, unknown>) => ({ kind: 'sign', label: null, ...values });

describe('signature fields', () => {
  it('appends a signature page to a PDF with no tags and no fields', async () => {
    const client = await arrange(201);
    const response = await create(client, makePlainPDF(2));
    expect(fieldsOf(response)).toEqual([field({ page: 3, x: 72, y: 576, width: 288, height: 72, source: 'appended' })]);
  });

  it('returns the rectangle of each text tag, also for an uploaded file_ ID, and appends no page', async () => {
    const client = await arrange(202);
    const pdf = makePDF([
      { texts: [{ text: 'Synthetic agreement', x: 72, y: 720 }, { text: '{{sign}}', x: 100, y: 200 }] },
      { texts: [{ text: '{{sign:Witness}}', x: 72, y: 300 }, { text: '{{date}}', x: 400, y: 300 }] },
    ]);
    const expected = [
      field({ page: 1, x: 100, y: 197, width: 180, height: 36, source: 'tag' }),
      field({ page: 2, x: 72, y: 297, width: 180, height: 36, source: 'tag', label: 'Witness' }),
      field({ page: 2, x: 400, y: 297, width: 108, height: 24, source: 'tag', kind: 'date' }),
    ];
    expect(fieldsOf(await create(client, pdf))).toEqual(expected);

    const form = new FormData();
    form.set('file', pdfBlob(pdf));
    const uploaded = await client.post('/v1/files', { form });
    expect(uploaded.status).toBe(201);
    const attached = await client.post('/v1/signature_requests', { json: { file: uploaded.body['id'], signer: { name: 'Test Signer' } } });
    expect(fieldsOf(attached)).toEqual(expected);
  });

  it('places tags in the displayed space of a rotated and a cropped page, and checks rectangles against it', async () => {
    const client = await arrange(203);
    const pages: SyntheticPage[] = [
      // Displayed 400 by 600; the field is moved left to stay inside the CropBox.
      { cropBox: [100, 100, 500, 700], texts: [{ text: '{{sign}}', x: 450, y: 650 }] },
      // Turned 90 degrees clockwise: displayed 640 by 500, text set upright for the reader.
      { rotate: 90, cropBox: [50, 60, 550, 700], texts: [{ text: '{{sign}}', x: 400, y: 300, angle: 90 }] },
      // 180: the tag's glyphs cover user x 61.96 to 100 and y 188 to 203,
      // so displayed (612 - x, 792 - y) gives a box at (512, 589); the
      // 180-point field is moved left to x 432 to stay on the page.
      { rotate: 180, texts: [{ text: '{{sign}}', x: 100, y: 200, angle: 180 }] },
      // 270: glyphs cover user x 97 to 112 and y 161.96 to 200, so
      // displayed (792 - y, x) on the 792 by 612 page gives (592, 97).
      { rotate: 270, texts: [{ text: '{{sign}}', x: 100, y: 200, angle: 270 }] },
    ];
    const response = await create(client, makePDF(pages), {
      'signature_fields[0][page]': '2', 'signature_fields[0][x]': '600', 'signature_fields[0][y]': '0',
      'signature_fields[0][width]': '40', 'signature_fields[0][height]': '20',
    });
    expect(fieldsOf(response)).toEqual([
      field({ page: 1, x: 220, y: 547, width: 180, height: 36, source: 'tag' }),
      field({ page: 2, x: 240, y: 147, width: 180, height: 36, source: 'tag' }),
      field({ page: 3, x: 432, y: 589, width: 180, height: 36, source: 'tag' }),
      field({ page: 4, x: 592, y: 97, width: 180, height: 36, source: 'tag' }),
      field({ page: 2, x: 600, y: 0, width: 40, height: 20, source: 'rect' }),
    ]);

    const offPage = await create(client, makePDF(pages), {
      'signature_fields[0][page]': '2', 'signature_fields[0][x]': '0', 'signature_fields[0][y]': '490',
      'signature_fields[0][width]': '10', 'signature_fields[0][height]': '20',
    });
    expect([offPage.status, errorCode(offPage), offPage.body['error']]).toMatchObject([400, 'parameter_invalid', { param: 'signature_fields.0.height' }]);
  });

  it('places a field after every occurrence of an anchor, moved by its offsets', async () => {
    const client = await arrange(204);
    const anchorPage: SyntheticPage = { texts: [{ text: 'Signature:', x: 72, y: 100 }] };
    const response = await create(client, makePDF([anchorPage, anchorPage]), {
      'signature_fields[0][anchor]': 'Signature:', 'signature_fields[0][offset_x]': '4', 'signature_fields[0][offset_y]': '-4',
    });
    // "Signature:" in Helvetica 12 is 54.696 points wide.
    const placed = { x: 130.7, y: 93, width: 180, height: 36, source: 'anchor' };
    expect(fieldsOf(response)).toEqual([field({ page: 1, ...placed }), field({ page: 2, ...placed })]);
  });

  // verify-09, V9-2: the analysis copy drops font programs, so text and
  // positions must come from the encoding and /Widths alone, as they did
  // with the programs.
  it('reads tags and anchors in embedded TrueType and CFF fonts from their encoding and /Widths', async () => {
    const client = await arrange(208);
    const texts = [{ text: 'Signature:', x: 72, y: 100, size: 12 }, { text: '{{sign}}', x: 300, y: 400, size: 12 }];
    // "Signature:" is 5,020 units in the synthetic /Widths, 60.24 points at
    // 12; the programs' advances of 1,000 would make it 120.
    const expected = [
      field({ page: 1, x: 300, y: 397, width: 180, height: 36, source: 'tag' }),
      field({ page: 1, x: 136.24, y: 93, width: 180, height: 36, source: 'anchor' }),
    ];
    for (const kind of ['truetype', 'cff'] as const) {
      const response = await create(client, makeFontPDF(kind, texts), {
        'signature_fields[0][anchor]': 'Signature:', 'signature_fields[0][offset_x]': '4', 'signature_fields[0][offset_y]': '-4',
      });
      expect(fieldsOf(response), kind).toEqual(expected);
    }
  });

  it('fails a missing anchor or a near-miss of a tag with signature_field_not_found, storing and charging nothing', async () => {
    const client = await arrange(205);
    const missing = await create(client, makePDF([{ texts: [{ text: 'Signature:', x: 72, y: 100 }] }]), { 'signature_fields[0][anchor]': 'Sign here' });
    expect([missing.status, errorCode(missing), missing.body['error']]).toMatchObject([400, 'signature_field_not_found', { param: 'signature_fields.0.anchor' }]);
    // "{{si" in Helvetica 12 is 16.68 points wide; 2.3 points on, pdfjs
    // reads the next run after a space.
    const nearMisses: SyntheticText[][] = [
      [{ text: '{{Sign}}', x: 72, y: 100 }], [{ text: '{{signature}}', x: 72, y: 100 }], [{ text: '{{date:x}}', x: 72, y: 100 }],
      [{ text: '{{si gn}}', x: 72, y: 100 }], [{ text: '{{sign} }', x: 72, y: 100 }], [{ text: '{{sign:}}', x: 72, y: 100 }],
      [{ text: '{{si', x: 72, y: 100 }, { text: 'gn}}', x: 90.98, y: 100 }],
      // verify-07, V7-2: numbered, hyphenated and misspelled tags, and
      // Adobe Sign style tags a caller migrating templates leaves behind.
      ...['{{signature1}}', '{{sign_here_1}}', '{{sign-here}}', '{{dtae}}', '{{dates}}', '{{Sig_es_:signer1:signature}}', '{{Dte_es_:signer1:date}}']
        .map((text) => [{ text, x: 72, y: 100 }]),
      // verify-08, V8-3: date with a letter swapped, added or missing.
      ...['{{daet}}', '{{ddate}}', '{{dte}}', '{{dat}}'].map((text) => [{ text, x: 72, y: 100 }]),
    ];
    for (const texts of nearMisses) {
      const refused = await create(client, makePDF([{ texts }]));
      expect([refused.status, errorCode(refused), refused.body['error']], JSON.stringify(texts)).toMatchObject([400, 'signature_field_not_found', { param: 'file' }]);
    }

    expect(await app.sql('select (select count(*) from requests)::int as requests, (select count(*) from files)::int as files, (select count(*) from request_charges)::int as charges, (select count(*) from custody_events)::int as custody'))
      .toEqual([{ requests: 0, files: 0, charges: 0, custody: 0 }]);
    expect(app.blobs.objects.size).toBe(0);
  });

  it('finds a spaced, split or wrapped tag and leaves template placeholders alone', async () => {
    const client = await arrange(206);
    const pdf = makePDF([
      { texts: [{ text: '{{ sign }}', x: 100, y: 200 }, { text: '{{si', x: 300, y: 200 }, { text: 'gn}}', x: 316.68, y: 200 }] },
      // Wrapped by the text layer: the label reads as one line.
      { texts: [{ text: 'Witness', x: 72, y: 300 }, { text: '{{sign:Synthetic', x: 130, y: 300 }, { text: 'Witness}} here', x: 72, y: 286 }] },
      { texts: [{ text: 'Dear {{signer_name}}, born {{date_of_birth}}, signed {{signed_at}}', x: 72, y: 500 }] },
    ]);
    expect(fieldsOf(await create(client, pdf))).toEqual([
      field({ page: 1, x: 100, y: 197, width: 180, height: 36, source: 'tag' }),
      field({ page: 1, x: 300, y: 197, width: 180, height: 36, source: 'tag' }),
      field({ page: 2, x: 130, y: 297, width: 180, height: 36, source: 'tag', label: 'Synthetic Witness' }),
    ]);
    // verify-08, V8-3: one replaced letter from date is a word, not a tag.
    const placeholders = makePDF([{ texts: [
      { text: '{{signer_name}} {{date_of_birth}} {{signed_at}} {{name}}', x: 72, y: 500 },
      { text: '{{rate}} {{rate_1}} {{data}} {{late}} {{Kate}} {{Dave}}', x: 72, y: 480 },
    ] }]);
    expect(fieldsOf(await create(client, placeholders))).toEqual([field({ page: 2, x: 72, y: 576, width: 288, height: 72, source: 'appended' })]);
  });

  it('refuses the 101st field as it is found, so a page of many tags fails fast', async () => {
    const client = await arrange(207);
    const tags = (count: number): SyntheticText[] => Array.from({ length: count }, (_, index) => ({ text: '{{date}}', x: (index * 7) % 600, y: 1 + ((index * 3) % 780), size: 1 }));
    const refused = await create(client, makePDF([{ texts: tags(101) }]));
    expect([refused.status, errorCode(refused), refused.body['error']]).toMatchObject([400, 'parameter_invalid', { param: 'signature_fields' }]);
    expect(await app.sql('select (select count(*) from requests)::int as requests, (select count(*) from files)::int as files')).toEqual([{ requests: 0, files: 0 }]);

    // The verifier's page of 32,000 tags took 18 s in our code before the
    // cap was checked as fields are found. The near-miss after them would
    // fail differently if the scan went on past the 101st.
    const layout = await readPDFLayout((await inspectPDF(makePDF([{ texts: [...tags(32_000), { text: '{{Sign}}', x: 300, y: 400 }] }]), 'file')).analysisCopy, 'file');
    const started = process.cpuUsage();
    expect(() => resolveSignatureFields(layout, [])).toThrow(expect.objectContaining({ code: 'ERR_INVALID_REQUEST', param: 'signature_fields' }));
    expect(checkCPUBudget(started, 0.25)).toBe(true);
  }, 30_000);
});
