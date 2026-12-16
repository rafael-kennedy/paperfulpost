// The dev intake's test fixtures (plan 0002, unit 5p): accounts with a
// price list, link requests created through the API with each stamped
// page's QR text, and calls to the intake-dev app on its own origin, as
// the page makes them.
import { PDFDocument } from 'pdf-lib';
import QRCode from 'qrcode';
import { expect } from 'vitest';
import { INTAKE_API_PATH, type Crop } from '@/intake/intake-shared';
import { seedAccount, seedPriceList, type SeededAccount } from '@/seed/scenarios/scenario-builders';
import { makePlainPDF, pdfBlob } from '@/test-utils/make-documents';
import { decodePageQRCodes, readPageContents } from '@/test-utils/read-stamped-pdf';
import { startScenario } from '@/test-utils/scenario';
import { TEST_INTAKE_ORIGIN, type TestApp } from '@/test-utils/setup-app';
import { createTestClient, type TestClient } from '@/test-utils/test-client';

export function latin1(text: string): Uint8Array {
  return Uint8Array.from(text, (character) => character.charCodeAt(0));
}

export function readLatin1(bytes: Uint8Array): string {
  return new TextDecoder('latin1').decode(bytes);
}

export function toBase64(bytes: Uint8Array): string {
  let binary = '';
  for (let index = 0; index < bytes.length; index += 0x8000) binary += String.fromCharCode(...bytes.subarray(index, index + 0x8000));
  return btoa(binary);
}

export type Stamped = { readonly id: string; readonly pdf: Uint8Array; readonly codes: readonly { readonly scanPage: number; readonly text: string }[] };
export type IntakeResponse = { readonly status: number; readonly body: Record<string, unknown> };

// A crop as the renderer sends it: a PNG of the QR code holding text, on
// page of the file at index source, claiming claimed.
export async function makeCrop(page: number, text: string, options: { readonly claimed?: string; readonly source?: number } = {}): Promise<Crop> {
  const png = (await QRCode.toDataURL(text, { errorCorrectionLevel: 'Q' })).replace(/^data:image\/png;base64,/u, '');
  return { source: options.source ?? 0, page, claimed_text: options.claimed ?? text, png_base64: png, box: { x: 0, y: 0, width: 100, height: 100 } };
}

export async function cropsFor(stamped: Stamped, source = 0): Promise<Crop[]> {
  return Promise.all(stamped.codes.map(async (code) => makeCrop(code.scanPage, code.text, { source })));
}

// The hint printed beside a page's QR code, from the code's text.
export function hintOf(text: string): string {
  return `${text.slice(2, 6)}-${text.slice(6, 10)}`;
}

export function createIntakeFixtures(app: TestApp) {
  const arrange = async (seed: number): Promise<{ account: SeededAccount; other: SeededAccount; client: TestClient; otherClient: TestClient }> => {
    const context = startScenario(app, seed);
    await seedPriceList(context);
    const account = await seedAccount(context);
    const other = await seedAccount(context);
    return { account, other, client: createTestClient(app, account.testKey.raw), otherClient: createTestClient(app, other.testKey.raw) };
  };

  // A link request created through the API, its stamped PDF read from
  // pdf_url, and the QR text of each stamped page.
  const createStamped = async (client: TestClient, pages = 2, fields: Readonly<Record<string, string>> = {}): Promise<Stamped> => {
    const form = new FormData();
    form.set('file', pdfBlob(makePlainPDF(pages)));
    form.set('signer[name]', 'Test Signer');
    form.set('metadata[ref]', 'loop');
    for (const [key, value] of Object.entries(fields)) form.set(key, value);
    const created = await client.post('/v1/signature_requests', { form });
    expect(created.status, JSON.stringify(created.body)).toBe(201);
    const pdf = new Uint8Array(await (await app.files.request(String(created.body['pdf_url']))).arrayBuffer());
    const document = await PDFDocument.load(pdf);
    const codes: { scanPage: number; text: string }[] = [];
    for (const [index, page] of document.getPages().entries()) {
      const text = (await decodePageQRCodes(readPageContents(document, page))).texts[0];
      if (text !== undefined) codes.push({ scanPage: index + 1, text });
    }
    return { id: String(created.body['id']), pdf, codes };
  };

  // A call as the page makes it: url names the host the browser asked
  // for, origin its Origin header.
  const callIntake = async (path: string, body?: unknown, options: { readonly origin?: string; readonly url?: string } = {}): Promise<IntakeResponse> => {
    const origin = options.origin ?? TEST_INTAKE_ORIGIN;
    const init = body === undefined ? {} : { method: 'POST', headers: { origin, 'content-type': 'application/json' }, body: JSON.stringify(body) };
    const response = await app.intake.request(`${options.url ?? TEST_INTAKE_ORIGIN}${INTAKE_API_PATH}${path}`, init);
    const text = await response.text();
    return { status: response.status, body: response.headers.get('content-type') === 'application/pdf' ? { pdf: text.length } : (JSON.parse(text) as Record<string, unknown>) };
  };

  const upload = async (files: readonly Uint8Array[]): Promise<string> => {
    const response = await callIntake('/intakes', { files: files.map((bytes, index) => ({ name: `scan-${String(index)}`, data_base64: toBase64(bytes) })) });
    expect(response.status, JSON.stringify(response.body)).toBe(201);
    return String(response.body['id']);
  };

  const readRequest = async (client: TestClient, id: string): Promise<Record<string, unknown>> => (await client.get(`/v1/signature_requests/${id}`)).body;

  const eventTypes = async (id: string): Promise<string[]> =>
    (await app.sql<{ type: string }>('select type from events where request_id = $1 order by created_at, id', [id])).map((row) => row.type);

  return { arrange, createStamped, callIntake, upload, readRequest, eventTypes };
}
