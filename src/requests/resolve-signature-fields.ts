// Where the signer signs (unit 2b; api.md, Signature placement): text tags
// found in the PDF, anchors and rectangles from signature_fields, or, with
// none of these, a page appended after the document. Every field resolves
// to a rectangle on the displayed page (see build-page-layout.ts), which
// the response shows so the caller can check it. Anything that cannot be
// placed fails the create before it stores or charges anything.
import { createParamError } from '@/errors/app-error';
import type { PDFLayout } from '@/files/files-contract';
import type { SIGNATURE_FIELD_KINDS, SIGNATURE_FIELD_SOURCES } from '@/requests/requests-shared';
import type { CreateRequestInput } from '@/requests/signature-request-schemas';

type FieldKind = (typeof SIGNATURE_FIELD_KINDS)[number];
type FieldInput = NonNullable<CreateRequestInput['signature_fields']>[number];
type Rect = { readonly x: number; readonly y: number; readonly width: number; readonly height: number };
type Size = { readonly width: number; readonly height: number };

export type ResolvedField = Rect & {
  readonly source: (typeof SIGNATURE_FIELD_SOURCES)[number];
  readonly kind: FieldKind;
  readonly label: string | null;
  readonly anchorText: string | null;
  readonly page: number;
  // The displayed box of the tag text itself, which unit 3 whites out.
  readonly tagBox: Rect | null;
};

// Room for a handwritten signature or date when a tag or anchor gives only
// a position.
const FIELD_SIZE: Readonly<Record<FieldKind, Size>> = { sign: { width: 180, height: 36 }, date: { width: 108, height: 24 } };
// Unit 2's appended signature page: US Letter, one field near the top.
const APPENDED_FIELD: Rect = { x: 72, y: 576, width: 288, height: 72 };
// Bounds the rows one create writes; signature_fields itself allows 20.
const MAX_RESOLVED_FIELDS = 100;
// Rectangles may touch the page edge despite float rounding.
const EDGE_TOLERANCE = 0.01;

// Anything written as {{...}} on one line. A tag is exactly {{sign}},
// {{sign:Label}} or {{date}}; other text that starts like a tag ({{ sign }},
// {{Sign}}, {{signature}}) is refused, not ignored, so a misspelled tag
// never silently becomes an appended page.
const BRACED_PATTERN = /\{\{([^{}\n]{0,120})\}\}/gu;
const TAG_LIKE_PATTERN = /^\s*(sign|date)/iu;
const SIGN_TAG_PATTERN = /^sign(?::([^{}\n]{1,100}))?$/u;

type Tag = { readonly kind: FieldKind; readonly label: string | null };

function parseTag(inner: string): Tag | 'not_a_tag' | 'malformed' {
  if (!TAG_LIKE_PATTERN.test(inner)) return 'not_a_tag';
  if (inner === 'date') return { kind: 'date', label: null };
  const sign = SIGN_TAG_PATTERN.exec(inner);
  if (sign === null) return 'malformed';
  const label = sign[1]?.trim() ?? null;
  if (label === '') return 'malformed';
  return { kind: 'sign', label };
}

function round(value: number): number {
  return Math.round(value * 100) / 100;
}

// Moves a field inside its page, shrinking it only if the page is smaller.
function fitToPage(rect: Rect, page: Size): Rect {
  const width = Math.min(rect.width, page.width);
  const height = Math.min(rect.height, page.height);
  const x = Math.min(Math.max(rect.x, 0), page.width - width);
  const y = Math.min(Math.max(rect.y, 0), page.height - height);
  return { x: round(x), y: round(y), width: round(width), height: round(height) };
}

function findTags(layout: PDFLayout): ResolvedField[] {
  const fields: ResolvedField[] = [];
  for (const [index, page] of layout.pages.entries()) {
    for (const match of page.text.matchAll(BRACED_PATTERN)) {
      const tag = parseTag(match[1] ?? '');
      if (tag === 'not_a_tag') continue;
      const box = tag === 'malformed' ? null : page.locate(match.index, match.index + match[0].length);
      if (tag === 'malformed' || box === null) throw createParamError('ERR_SIGNATURE_FIELD_NOT_FOUND', 'file');
      const size = FIELD_SIZE[tag.kind];
      const rect = fitToPage({ x: box.x, y: box.y, width: Math.max(box.width, size.width), height: Math.max(box.height, size.height) }, page);
      fields.push({ ...rect, source: 'tag', ...tag, anchorText: null, page: index + 1, tagBox: box });
    }
  }
  return fields;
}

function buildAnchorPattern(anchor: string): RegExp {
  const escaped = anchor.trim().replace(/[.*+?^${}()|[\]\\]/gu, '\\$&');
  return new RegExp(escaped.replace(/\s+/gu, '[ \\t]+'), 'gu');
}

// Every occurrence of the anchor text gets a field, placed after the
// anchor on its baseline and moved by the offsets, as DocuSign does.
function findAnchor(layout: PDFLayout, field: Extract<FieldInput, { anchor: string }>, param: string): ResolvedField[] {
  if (field.anchor.trim() === '') throw createParamError('ERR_INVALID_REQUEST', param);
  const pattern = buildAnchorPattern(field.anchor);
  const size = FIELD_SIZE[field.kind];
  const fields: ResolvedField[] = [];
  for (const [index, page] of layout.pages.entries()) {
    for (const match of page.text.matchAll(pattern)) {
      const box = page.locate(match.index, match.index + match[0].length);
      if (box === null) throw createParamError('ERR_SIGNATURE_FIELD_NOT_FOUND', param);
      const rect = fitToPage({ x: box.x + box.width + field.offset_x, y: box.y + field.offset_y, ...size }, page);
      fields.push({ ...rect, source: 'anchor', kind: field.kind, label: field.label ?? null, anchorText: field.anchor, page: index + 1, tagBox: null });
    }
  }
  if (fields.length === 0) throw createParamError('ERR_SIGNATURE_FIELD_NOT_FOUND', param);
  return fields;
}

function checkRect(layout: PDFLayout, field: Extract<FieldInput, { page: number }>, param: string): ResolvedField {
  const page = layout.pages[field.page - 1];
  if (page === undefined) throw createParamError('ERR_INVALID_REQUEST', `${param}.page`);
  if (field.x + field.width > page.width + EDGE_TOLERANCE) throw createParamError('ERR_INVALID_REQUEST', `${param}.width`);
  if (field.y + field.height > page.height + EDGE_TOLERANCE) throw createParamError('ERR_INVALID_REQUEST', `${param}.height`);
  return { ...fitToPage(field, page), source: 'rect', kind: field.kind, label: field.label ?? null, anchorText: null, page: field.page, tagBox: null };
}

export function resolveSignatureFields(layout: PDFLayout, requested: readonly FieldInput[]): ResolvedField[] {
  const fields = findTags(layout);
  for (const [index, field] of requested.entries()) {
    const param = `signature_fields.${String(index)}`;
    if ('anchor' in field) fields.push(...findAnchor(layout, field, `${param}.anchor`));
    else fields.push(checkRect(layout, field, param));
  }
  if (fields.length > MAX_RESOLVED_FIELDS) throw createParamError('ERR_INVALID_REQUEST', 'signature_fields');
  if (fields.length > 0) return fields;
  return [{ ...APPENDED_FIELD, source: 'appended', kind: 'sign', label: null, anchorText: null, page: layout.pages.length + 1, tagBox: null }];
}
