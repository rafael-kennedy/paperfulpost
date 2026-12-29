// The staff intake's test fixtures: accounts with a price list and live
// readiness, link requests created through the API with each stamped
// page's QR text, staff members with roles, and calls to the staff app's
// intake routes as the intake page makes them, signed in locally as a
// given staff member.
import { PDFDocument } from 'pdf-lib';
import QRCode from 'qrcode';
import { expect } from 'vitest';
import { checkSheetSchema, INTAKE_API_PATH, type CheckSheet, type Crop, type ReviewBody } from '@/intake/intake-shared';
import { createRng } from '@/seed/create-rng';
import { insertGeneratedRow } from '@/seed/insert-generated-row';
import { seedAccount, seedAPIKey, seedPriceList, type SeededAccount } from '@/seed/scenarios/scenario-builders';
import { seedLiveReadiness } from '@/seed/scenarios/seed-live-readiness';
import { generateStaff } from '@/staff/generate-staff';
import { generateStaffRole } from '@/staff/generate-staff-role';
import { staffRolesTable, staffTable } from '@/staff/staff-schema';
import type { StaffRole } from '@/staff/staff-shared';
import { makePlainPDF, pdfBlob } from '@/test-utils/make-documents';
import { decodePageQRCodes, readPageContents } from '@/test-utils/read-stamped-pdf';
import { startScenario } from '@/test-utils/scenario';
import { TEST_STAFF_ORIGIN, type TestApp } from '@/test-utils/setup-app';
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

// The staff members the fixtures sign in as: two of the staff, the admin,
// who does staff work with that one grant, and one with no role.
export const STAFF = { clerk: 'clerk@example.com', colleague: 'colleague@example.com', admin: 'admin@example.com', nobody: 'nobody@example.com' } as const;

type StaffName = keyof typeof STAFF;
const STAFF_GRANTS: readonly (readonly [StaffName, StaffRole | null])[] = [['clerk', 'staff'], ['colleague', 'staff'], ['admin', 'admin'], ['nobody', null]];

// A document of the test's own, and more form fields (signature fields,
// attestation).
type StampedExtra = { readonly pdf?: Uint8Array; readonly form?: Readonly<Record<string, string>> };

// An answer other than all signed, and who gives it, the clerk if not
// given.
type Review = { readonly answer?: ReviewBody['answer']; readonly blankFields?: readonly number[]; readonly by?: string };

type Arranged = {
  readonly account: SeededAccount; readonly other: SeededAccount; readonly live: TestClient; readonly test: TestClient; readonly otherLive: TestClient; readonly liveKey: string;
  readonly staffIDs: ReadonlyMap<StaffName, string>;
};

export function createIntakeFixtures(app: TestApp) {
  const grantStaff = async (seed: number): Promise<ReadonlyMap<StaffName, string>> => {
    const rng = createRng(seed);
    const ids = new Map<StaffName, string>();
    for (const [name, role] of STAFF_GRANTS) {
      const staff = generateStaff({ email: STAFF[name] }, rng);
      await insertGeneratedRow(app.sql, staffTable, staff);
      if (role !== null) await insertGeneratedRow(app.sql, staffRolesTable, generateStaffRole({ staffID: staff.id, role }, rng));
      ids.set(name, staff.id);
    }
    return ids;
  };

  // Live mode on, two accounts past the go-live gate, each with a live key, the first
  // with a test key too, and the staff members.
  const arrange = async (seed: number): Promise<Arranged> => {
    const context = startScenario(app, seed);
    await app.sql('update platform_settings set live_mode_enabled = true where id = 1');
    await seedPriceList(context);
    const account = await seedAccount(context);
    const other = await seedAccount(context);
    const liveKey = await seedAPIKey(context, account, 'live');
    const otherLiveKey = await seedAPIKey(context, other, 'live');
    await seedLiveReadiness(context, account);
    await seedLiveReadiness(context, other);
    return {
      account, other, live: createTestClient(app, liveKey.raw), test: createTestClient(app, account.testKey.raw), otherLive: createTestClient(app, otherLiveKey.raw), liveKey: liveKey.raw,
      staffIDs: await grantStaff(seed),
    };
  };

  // A link request created through the API, its stamped PDF read from
  // pdf_url, and the QR text of each stamped page.
  const createStamped = async (client: TestClient, pages = 2, extra: StampedExtra = {}): Promise<Stamped> => {
    const form = new FormData();
    form.set('file', pdfBlob(extra.pdf ?? makePlainPDF(pages)));
    form.set('signer[name]', 'Test Signer');
    form.set('metadata[ref]', 'loop');
    for (const [name, value] of Object.entries(extra.form ?? {})) form.set(name, value);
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

  // A call as the intake page makes it, signed in as the staff member
  // with the given email.
  const callStaff = async (email: string, path: string, body?: unknown): Promise<IntakeResponse> => {
    const init = body === undefined ? {} : { method: 'POST', headers: { origin: TEST_STAFF_ORIGIN, 'content-type': 'application/json' }, body: JSON.stringify(body) };
    const response = await app.staffAs(email).request(`${TEST_STAFF_ORIGIN}${INTAKE_API_PATH}${path}`, init);
    return { status: response.status, body: parseJSONObject(await response.text()) };
  };

  // Opens one envelope: a one-page PDF as its image, and the given files
  // as its contents.
  const open = async (files: readonly Uint8Array[], email: string = STAFF.clerk): Promise<string> => {
    const response = await callStaff(email, '/intakes', {
      envelope: { name: 'envelope.pdf', data_base64: toBase64(makePlainPDF(1)) },
      files: files.map((bytes, index) => ({ name: `scan-${String(index)}`, data_base64: toBase64(bytes) })),
      postmark_date: '2026-01-02',
    });
    expect(response.status, JSON.stringify(response.body)).toBe(201);
    return String(response.body['id']);
  };

  // The whole scan step: open, match every crop, finish.
  const scan = async (stamped: readonly Stamped[], email: string = STAFF.clerk): Promise<{ readonly intake: string; readonly outcome: unknown }> => {
    const intake = await open(stamped.map((one) => one.pdf), email);
    const crops = (await Promise.all(stamped.map(async (one, source) => cropsFor(one, source)))).flat();
    const matched = await callStaff(email, `/intakes/${intake}/match`, { crops });
    expect(matched.status, JSON.stringify(matched.body)).toBe(200);
    const finished = await callStaff(email, `/intakes/${intake}/finish`, {});
    expect(finished.status, JSON.stringify(finished.body)).toBe(200);
    return { intake, outcome: finished.body['outcome'] };
  };

  // The answer to one request's pages, all signed if not given.
  const review = async (intake: string, requestID: string, given: Review = {}): Promise<IntakeResponse> =>
    callStaff(given.by ?? STAFF.clerk, `/intakes/${intake}/review`, { request_id: requestID, answer: given.answer ?? 'signed', blank_fields: given.blankFields ?? [] });

  // An answer the server took.
  const reviewed = async (intake: string, requestID: string, given: Review = {}): Promise<void> => {
    const answered = await review(intake, requestID, given);
    expect(answered.status, JSON.stringify(answered.body)).toBe(200);
  };

  const readSheet = async (intake: string, requestID: string, email: string = STAFF.clerk): Promise<CheckSheet> =>
    checkSheetSchema.parse((await callStaff(email, `/intakes/${intake}/requests/${requestID}`)).body);

  const readRequest = async (client: TestClient, id: string): Promise<Record<string, unknown>> => (await client.get(`/v1/signature_requests/${id}`)).body;

  const eventTypes = async (id: string): Promise<string[]> =>
    (await app.sql<{ type: string }>('select type from events where request_id = $1 order by created_at, id', [id])).map((row) => row.type);

  const intakeObjects = (intake: string): string[] => [...app.blobs.objects.keys()].filter((key) => key.startsWith(`intake/${intake}/`));

  return { arrange, createStamped, callStaff, open, scan, review, reviewed, readSheet, readRequest, eventTypes, intakeObjects };
}

function parseJSONObject(text: string): Record<string, unknown> {
  const parsed: unknown = JSON.parse(text);
  return typeof parsed === 'object' && parsed !== null ? Object.fromEntries(Object.entries(parsed)) : {};
}
