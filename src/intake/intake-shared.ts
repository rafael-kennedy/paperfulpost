// What the staff Worker's intake routes and the intake page share: the
// routes, the request and answer shapes, the QR text and typed hint forms,
// and the upload caps. Browser-safe: no server import.
import { z } from 'zod';
import { MAX_SCAN_BYTES, MAX_SCAN_PAGES } from '@/files/files-shared';
import { STAFF_API_PATH } from '@/staff/staff-shared';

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

// The page is served at INTAKE_PAGE_PATH on the staff host; its JSON
// routes sit under INTAKE_API_PATH. The sandboxed renderer is its own
// document.
export const INTAKE_PAGE_PATH = '/intake';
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

const POSTAGE_KINDS = ['stamp', 'meter', 'permit', 'prepaid_label', 'other'] as const;

export const pickupBodySchema = z.object({ box: z.string().trim().min(1).max(64), envelope_count: z.number().int().min(0).max(1000) });

// The return address as keyed from the envelope, sealed under the intake's
// key; null when there is none.
const returnAddressSchema = z.object({
  name: z.string().max(200).optional(), line1: z.string().min(1).max(200), line2: z.string().max(200).optional(),
  city: z.string().min(1).max(100), state: z.string().min(2).max(40), postal_code: z.string().min(3).max(20),
});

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
export const outcomeBodySchema = z.object({ request_id: z.string().regex(/^sr_[A-Za-z0-9]{1,64}$/u), outcome: z.enum(['signed', 'refused']) });
export const viewBodySchema = z.object({ scan_page: z.number().int().min(1).max(MAX_SCAN_PAGES).nullable(), kind: z.enum(['upload', 'envelope', 'scan', 'stamped']) });

export const INTAKE_STATES = ['open', 'split', 'unmatched', 'completed', 'missing_page', 'discarded'] as const;
export const INTAKE_STEPS = ['scan', 'split_review', 'check', 'attest', 'file'] as const;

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

export const errorAnswerSchema = z.object({ error: z.string() });

// The renderer's messages: the page sends it one file at a time
// and it answers with the file's page count and every QR crop it found.
export const RENDERER_MESSAGES = { render: 'pfp-intake:render', rendered: 'pfp-intake:rendered', ready: 'pfp-intake:ready' } as const;
export const renderedMessageSchema = z.object({
  type: z.literal(RENDERER_MESSAGES.rendered),
  index: z.number().int().min(0),
  page_count: z.number().int().min(0).max(MAX_SCAN_PAGES),
  crops: z.array(cropSchema.omit({ source: true })),
  failed: z.boolean(),
});
export type RenderedMessage = z.infer<typeof renderedMessageSchema>;
