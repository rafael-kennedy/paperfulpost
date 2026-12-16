// What the dev intake page and the intake-dev Worker share (plan 0002,
// unit 5p): the routes, the request and answer shapes, the QR text and
// typed hint forms, and the upload caps. Browser-safe: no server import.
import { z } from 'zod';
import { MAX_SCAN_BYTES, MAX_SCAN_PAGES } from '@/files/files-shared';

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

// The page is served at INTAKE_PAGE_PATH; its JSON routes sit under
// INTAKE_API_PATH. The sandboxed renderer (R4-4) is its own document.
export const INTAKE_PAGE_PATH = '/dev/intake';
export const INTAKE_RENDERER_PATH = '/dev/intake/renderer';
export const INTAKE_API_PATH = '/dev/intake/api';

// A test-mode page code as its QR code holds it: PT and 26 Crockford
// base32 characters (stamp-corner.ts, formatQRText). Live codes (PL) are
// never matched here.
const TEST_QR_TEXT = /^PT([0-9A-HJKMNP-TV-Z]{26})$/u;

// The page code in a decoded QR text, or null for anything else.
export function readTestPageCode(text: string): string | null {
  return TEST_QR_TEXT.exec(text)?.[1] ?? null;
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
// differently never shifts another file's pages (verify-20, V20-4).
export const cropSchema = z.object({
  source: z.number().int().min(0).max(MAX_SCAN_PAGES - 1),
  page: z.number().int().min(1).max(MAX_SCAN_PAGES),
  claimed_text: z.string().max(64),
  png_base64: z.string().min(1).max(4 * 1024 * 1024),
  box: z.object({ x: z.number(), y: z.number(), width: z.number(), height: z.number() }),
});
export type Crop = z.infer<typeof cropSchema>;

export const uploadBodySchema = z.object({
  files: z.array(z.object({ name: z.string().max(200), data_base64: z.string().min(1) })).min(1).max(MAX_SCAN_PAGES),
});
export const matchBodySchema = z.object({ crops: z.array(cropSchema).max(MAX_SCAN_PAGES) });
export const hintBodySchema = z.object({
  scan_page: z.number().int().min(1).max(MAX_SCAN_PAGES),
  hint: z.string().max(32),
  request_id: z.string().max(80).nullable(),
});
export const completeBodySchema = z.object({ outcome: z.enum(['signed', 'refused']) });

export const INTAKE_STATES = ['open', 'completed', 'missing_page', 'discarded'] as const;

export const intakeAnswerSchema = z.object({
  id: z.string(),
  state: z.enum(INTAKE_STATES),
  scan_page_count: z.number().int(),
  request_id: z.string().nullable(),
  pages: z.array(z.object({ scan_page: z.number().int(), page: z.number().int(), match_method: z.enum(['qr', 'manual_code']) })),
  missing_pages: z.number().int().nullable(),
  // Set once the request completed with a result file.
  result_url: z.string().nullable(),
});
export type IntakeAnswer = z.infer<typeof intakeAnswerSchema>;

// A match that found pages of two or more requests: refused, nothing
// written, and the intake discarded.
export const refusedAnswerSchema = z.object({ error: z.literal('ERR_TRANSITION_INVALID'), requests: z.array(z.string()) });
export const errorAnswerSchema = z.object({ error: z.string() });

// The renderer's messages (R4-4): the page sends it one file at a time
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
