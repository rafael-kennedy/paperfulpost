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
import { makePDF, makePlainPDF, pdfBlob, type SyntheticPage } from '@/test-utils/make-documents';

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
    ];
    const response = await create(client, makePDF(pages), {
      'signature_fields[0][page]': '2', 'signature_fields[0][x]': '600', 'signature_fields[0][y]': '0',
      'signature_fields[0][width]': '40', 'signature_fields[0][height]': '20',
    });
    expect(fieldsOf(response)).toEqual([
      field({ page: 1, x: 220, y: 547, width: 180, height: 36, source: 'tag' }),
      field({ page: 2, x: 240, y: 147, width: 180, height: 36, source: 'tag' }),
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

  it('fails a missing anchor or a malformed tag with signature_field_not_found, storing and charging nothing', async () => {
    const client = await arrange(205);
    const missing = await create(client, makePDF([{ texts: [{ text: 'Signature:', x: 72, y: 100 }] }]), { 'signature_fields[0][anchor]': 'Sign here' });
    expect([missing.status, errorCode(missing), missing.body['error']]).toMatchObject([400, 'signature_field_not_found', { param: 'signature_fields.0.anchor' }]);
    const malformed = await create(client, makePDF([{ texts: [{ text: '{{ sign }}', x: 72, y: 100 }] }]));
    expect([malformed.status, errorCode(malformed), malformed.body['error']]).toMatchObject([400, 'signature_field_not_found', { param: 'file' }]);

    expect(await app.sql('select (select count(*) from requests)::int as requests, (select count(*) from files)::int as files, (select count(*) from request_charges)::int as charges, (select count(*) from custody_events)::int as custody'))
      .toEqual([{ requests: 0, files: 0, charges: 0, custody: 0 }]);
    expect(app.blobs.objects.size).toBe(0);
  });
});
