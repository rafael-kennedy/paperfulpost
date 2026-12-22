// What the staff Worker's intake routes and the intake page share: the
// routes, the request and answer shapes, the QR text and typed hint forms,
// and the upload caps. Browser-safe: no server import.
import { z } from 'zod';
import { MAX_SCAN_BYTES, MAX_SCAN_PAGES } from '@/files/files-shared';
import { STAFF_API_PATH, type StaffRole } from '@/staff/staff-shared';

export { MAX_SCAN_BYTES, MAX_SCAN_PAGES };

// The pdf Worker contract's SCAN_KINDS, which browser code cannot import.
export type UploadKind = 'pdf' | 'jpeg' | 'png';

const SIGNATURES: readonly { readonly kind: UploadKind; readonly bytes: readonly number[] }[] = [
  { kind: 'pdf', bytes: [0x25, 0x50, 0x44, 0x46, 0x2d] },
  { kind: 'jpeg', bytes: [0xff, 0xd8, 0xff] },
  { kind: 'png', bytes: [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a] },
];

// A file's kind by its magic bytes, never by name or declared type; null
// for anything else (a ZIP, HTML).
export function sniffScanKind(bytes: Uint8Array): UploadKind | null {
  return SIGNATURES.find((signature) => signature.bytes.every((byte, index) => bytes[index] === byte))?.kind ?? null;
}

// The intake's JSON routes on the staff host sit under INTAKE_API_PATH.
// The sandboxed renderer is its own document.
export const INTAKE_RENDERER_PATH = '/intake/renderer';
export const INTAKE_API_PATH = STAFF_API_PATH;

// A page code as its QR code holds it: PT (test mode) or PL (live mode)
// and 26 Crockford base32 characters (stamp-corner.ts, formatQRText).
const QR_TEXT = /^P([TL])([0-9A-HJKMNP-TV-Z]{26})$/u;

// The page code and its mode in a decoded QR text, or null for anything
// else.
export function readPageCode(text: string): { readonly mode: 'test' | 'live'; readonly code: string } | null {
  const found = QR_TEXT.exec(text);
  if (found?.[1] === undefined || found[2] === undefined) return null;
  return { mode: found[1] === 'T' ? 'test' : 'live', code: found[2] };
}

// The 8-character hint printed beside the QR code (7K3Q-X9M2), as typed:
// case, the dash and spaces do not matter. Null when it is not 8
// Crockford base32 characters.
export function normalizeHint(typed: string): string | null {
  const hint = typed.toUpperCase().replace(/[-\s]/gu, '');
  return /^[0-9A-HJKMNP-TV-Z]{8}$/u.test(hint) ? hint : null;
}

// One crop the renderer found: the uploaded file it came from (0-based, in
// upload order) and its page in that file (1-based), the text the browser
// decoded, the crop as a PNG in base64, and where on the page it was, in
// rendered pixels. The server numbers scan pages from its own page count
// of each file, so a file the renderer could not read or counted
// differently never shifts another file's pages.
const cropSchema = z.object({
  source: z.number().int().min(0).max(MAX_SCAN_PAGES - 1),
  page: z.number().int().min(1).max(MAX_SCAN_PAGES),
  claimed_text: z.string().max(64),
  png_base64: z.string().min(1).max(4 * 1024 * 1024),
  box: z.object({ x: z.number(), y: z.number(), width: z.number(), height: z.number() }),
});
export type Crop = z.infer<typeof cropSchema>;

const uploadSchema = z.object({ name: z.string().max(200), data_base64: z.string().min(1) });

export const POSTAGE_KINDS = ['stamp', 'meter', 'permit', 'prepaid_label', 'other'] as const;

export const pickupBodySchema = z.object({ box: z.string().trim().min(1).max(64), envelope_count: z.number().int().min(0).max(1000) });

// The return address as keyed from the envelope, sealed under the intake's
// key; null when there is none.
const returnAddressSchema = z.object({
  name: z.string().max(200).optional(), line1: z.string().min(1).max(200), line2: z.string().max(200).optional(),
  city: z.string().min(1).max(100), state: z.string().min(2).max(40), postal_code: z.string().min(3).max(20),
});

export type ReturnAddress = z.infer<typeof returnAddressSchema>;
export type PostageKind = (typeof POSTAGE_KINDS)[number];

export const openBodySchema = z.object({
  pickup_id: z.string().regex(/^pku_[A-Za-z0-9]{1,64}$/u),
  envelope: uploadSchema,
  files: z.array(uploadSchema).min(1).max(MAX_SCAN_PAGES),
  postmark_date: z.iso.date().nullable(),
  postmark_text: z.string().max(200).nullable(),
  postage_kind: z.enum(POSTAGE_KINDS).nullable(),
  return_address: returnAddressSchema.nullable(),
});
export type OpenBody = z.infer<typeof openBodySchema>;

export const matchBodySchema = z.object({ crops: z.array(cropSchema).max(MAX_SCAN_PAGES) });
export const hintBodySchema = z.object({
  scan_page: z.number().int().min(1).max(MAX_SCAN_PAGES),
  hint: z.string().max(32),
  request_id: z.string().regex(/^sr_[A-Za-z0-9]{1,64}$/u).nullable(),
});
const requestIDSchema = z.string().regex(/^sr_[A-Za-z0-9]{1,64}$/u);
export const outcomeBodySchema = z.object({ request_id: requestIDSchema, outcome: z.enum(['signed', 'refused']) });

// The verifier's checks and the attester's look (intake-check-functions.sql).
export const CONTENT_RESULTS = ['matches', 'differs'] as const;
export const FIELD_RESULTS = ['signed', 'blank', 'unclear', 'alternative_method'] as const;
export const ATTESTATION_FINDINGS = ['no_sign_of_printing', 'printed', 'alternative_method'] as const;
export const CORRECTION_REASONS = ['miskeyed', 'wrong_page_match', 'wrong_field_result', 'wrong_postmark', 'other'] as const;

export const contentCheckBodySchema = z.object({ request_id: requestIDSchema, scan_page: z.number().int().min(1).max(MAX_SCAN_PAGES), result: z.enum(CONTENT_RESULTS) });
export const fieldCheckBodySchema = z.object({ request_id: requestIDSchema, position: z.number().int().min(1).max(100), result: z.enum(FIELD_RESULTS) });
// The fixed checklist; the attester must have examined the original.
export const attestBodySchema = z.object({
  request_id: requestIDSchema,
  checklist: z.object({
    pen_impression: z.boolean(), surface_ink: z.boolean(), varying_pressure: z.boolean(), no_toner_sheen: z.boolean(), examined_original: z.literal(true),
  }).strict(),
  outcome: z.enum(ATTESTATION_FINDINGS),
});
export type AttestBody = z.infer<typeof attestBodySchema>;
export const correctionBodySchema = z.object({
  request_id: requestIDSchema,
  seq: z.number().int().min(1),
  correction: z.discriminatedUnion('field', [
    z.object({ field: z.literal('content_result'), scan_page: z.number().int().min(1).max(MAX_SCAN_PAGES), value: z.enum(CONTENT_RESULTS) }),
    z.object({ field: z.literal('field_result'), position: z.number().int().min(1).max(100), value: z.enum(FIELD_RESULTS) }),
  ]),
  reason: z.enum(CORRECTION_REASONS),
});
export type CorrectionBody = z.infer<typeof correctionBodySchema>;
export const reopenBodySchema = z.object({ staff_id: z.string().regex(/^stf_[A-Za-z0-9]{1,64}$/u) });

const stampMatrixSchema = z.tuple([z.number(), z.number(), z.number(), z.number(), z.number(), z.number()]);

// One request's check sheet: the pages this envelope brought, and the
// fields on them in the caller's page coordinates with their page's stamp
// transform.
export const checkSheetSchema = z.object({
  request_id: z.string(),
  status: z.string(),
  status_detail: z.string().nullable(),
  attestation: z.boolean(),
  pages: z.array(z.object({ scan_page: z.number().int(), page: z.number().int(), content_result: z.enum(CONTENT_RESULTS).nullable(), seq: z.number().int().nullable() })),
  fields: z.array(z.object({
    position: z.number().int(), page: z.number().int(), kind: z.enum(['sign', 'date']), x: z.number(), y: z.number(), width: z.number(), height: z.number(),
    result: z.enum(FIELD_RESULTS).nullable(), seq: z.number().int().nullable(), stamp_matrix: stampMatrixSchema,
  })),
});
export type CheckSheet = z.infer<typeof checkSheetSchema>;

type SheetField = CheckSheet['fields'][number];

// Where a field is on the stamped PDF: its page there (the cover sheet
// comes first) and its rectangle in that page's points from the bottom
// left, through the transform the pdf Worker drew the caller's page with.
// The transform is a uniform scale and a shift, so a rectangle stays one.
export function placeFieldOnStampedPage(field: SheetField): { readonly stampedPage: number; readonly x: number; readonly y: number; readonly width: number; readonly height: number } {
  const [a, b, c, d, e, f] = field.stamp_matrix;
  const corners = [[field.x, field.y], [field.x + field.width, field.y + field.height]].map(([x = 0, y = 0]) => [a * x + c * y + e, b * x + d * y + f]);
  const xs = corners.map(([x = 0]) => x);
  const ys = corners.map(([, y = 0]) => y);
  const left = Math.min(...xs);
  const bottom = Math.min(...ys);
  return { stampedPage: field.page + 1, x: left, y: bottom, width: Math.max(...xs) - left, height: Math.max(...ys) - bottom };
}
export const viewBodySchema = z.object({ scan_page: z.number().int().min(1).max(MAX_SCAN_PAGES).nullable(), kind: z.enum(['upload', 'envelope', 'scan', 'stamped']) });

export type DocumentView = { readonly scanPage: number | null; readonly kind: z.infer<typeof viewBodySchema>['kind'] };

export const INTAKE_STATES = ['open', 'split', 'unmatched', 'completed', 'missing_page', 'discarded'] as const;
export const INTAKE_STEPS = ['scan', 'split_review', 'check', 'attest', 'file'] as const;

// The role whose step each one is, as staff_claim_intake enforces it.
export const STEP_ROLES = { scan: 'receiver', split_review: 'verifier', check: 'verifier', attest: 'attester', file: 'custodian' } as const satisfies Record<(typeof INTAKE_STEPS)[number], StaffRole>;

// The intake as its holder sees it: no key, no document, no signer data.
export const intakeAnswerSchema = z.object({
  id: z.string(),
  state: z.enum(INTAKE_STATES),
  step: z.enum(INTAKE_STEPS).nullable(),
  scan_page_count: z.number().int(),
  scanned: z.boolean(),
  // Each uploaded file's page count, in upload order, while the upload is
  // kept: crops name a file and its page, and the server numbers scan
  // pages from these.
  source_pages: z.array(z.number().int()),
  pages: z.array(z.object({
    scan_page: z.number().int(), request_id: z.string(), page: z.number().int(), match_method: z.enum(['qr', 'manual_code']),
    test_page: z.boolean(), duplicate: z.boolean(),
  })),
  requests: z.array(z.object({
    request_id: z.string(), status: z.string(), status_detail: z.string().nullable(), derived_scan: z.string().nullable(), missing_pages: z.number().int(),
  })),
});
export type IntakeAnswer = z.infer<typeof intakeAnswerSchema>;

// One open envelope on the work list: its ID, next step, age and whether
// someone holds it. No document or signer data.
export const workListSchema = z.object({
  data: z.array(z.object({ intake_id: z.string(), step: z.enum(INTAKE_STEPS), created: z.iso.datetime(), held: z.boolean(), held_by_me: z.boolean() })),
});
export type WorkItem = z.infer<typeof workListSchema>['data'][number];

// Which page of a request's derived scan shows a scan page: the split
// builds it from the intake's pages of that request (test pages aside,
// duplicates included) in page order (app_intake_split_groups).
export function findDerivedScanPage(pages: IntakeAnswer['pages'], requestID: string, scanPage: number): number {
  const built = pages.filter((page) => page.request_id === requestID && !page.test_page).sort((a, b) => a.page - b.page || a.scan_page - b.scan_page);
  return built.findIndex((page) => page.scan_page === scanPage) + 1;
}

// The renderer's messages: the page sends it one file at a time and it
// answers with the file's page count and every QR crop it found, or sends
// it one PDF to draw named pages of, with rectangles in the page's points
// from the bottom left, and it answers with each page as a PNG and the
// rectangles in that image's pixels.
export const RENDERER_MESSAGES = {
  render: 'pfp-intake:render', rendered: 'pfp-intake:rendered', ready: 'pfp-intake:ready', draw: 'pfp-intake:draw', drawn: 'pfp-intake:drawn',
} as const;
export const renderedMessageSchema = z.object({
  type: z.literal(RENDERER_MESSAGES.rendered),
  index: z.number().int().min(0),
  page_count: z.number().int().min(0).max(MAX_SCAN_PAGES),
  crops: z.array(cropSchema.omit({ source: true })),
  failed: z.boolean(),
});
export type RenderedMessage = z.infer<typeof renderedMessageSchema>;

const rectangleSchema = z.object({ x: z.number(), y: z.number(), width: z.number(), height: z.number() });
export type Rectangle = z.infer<typeof rectangleSchema>;

export const pageDrawingSchema = z.object({ number: z.number().int().min(1), rectangles: z.array(rectangleSchema) });
export type PageDrawing = z.infer<typeof pageDrawingSchema>;

export const drawnMessageSchema = z.object({
  type: z.literal(RENDERER_MESSAGES.drawn),
  id: z.number().int().min(0),
  pages: z.array(z.object({ number: z.number().int(), png_base64: z.string(), width: z.number(), height: z.number(), rectangles: z.array(rectangleSchema) })),
  failed: z.boolean(),
});
export type DrawnMessage = z.infer<typeof drawnMessageSchema>;
export type DrawnPage = DrawnMessage['pages'][number];
