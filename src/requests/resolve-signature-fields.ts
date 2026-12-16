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
type PageLayout = PDFLayout['pages'][number];
type Size = { readonly width: number; readonly height: number };

export type ResolvedField = Rect & {
  readonly source: (typeof SIGNATURE_FIELD_SOURCES)[number];
  readonly kind: FieldKind;
  readonly label: string | null;
  readonly anchorText: string | null;
  readonly page: number;
  // The displayed boxes of the tag text itself, one per line it spans,
  // which unit 3 whites out.
  readonly tagBoxes: readonly Rect[];
};

// Room for a handwritten signature or date when a tag or anchor gives only
// a position.
const FIELD_SIZE: Readonly<Record<FieldKind, Size>> = { sign: { width: 180, height: 36 }, date: { width: 108, height: 24 } };
// Unit 2's appended signature page: US Letter, one field near the top.
const APPENDED_FIELD: Rect = { x: 72, y: 576, width: 288, height: 72 };
// Bounds the rows one create writes and, since it is checked as each
// field is found, the work a page of many tags or anchor matches costs;
// signature_fields itself allows 20.
const MAX_RESOLVED_FIELDS = 100;
// Rectangles may touch the page edge despite float rounding.
const EDGE_TOLERANCE = 0.01;

// A tag is {{sign}}, {{sign:Label}} or {{date}}. Whitespace and line
// breaks inside the braces are ignored around the keyword and the label,
// and runs of them inside a label read as one space, so a tag that the
// text layer wraps or spaces out is still found. Braced text that is
// nearly a tag (see readTag) is refused, so a tag the caller meant never
// silently becomes an appended page; any other {{...}}, such as a
// template's {{signer_name}}, is left alone. The match starts at the
// last of several opening braces and stops at the next brace, closed or
// not, so {{sign} } is seen as an unclosed {{sign.
const BRACED_PATTERN = /\{\{(?!\{)([^{}]{0,200})(\}\})?/gu;
const MAX_LABEL_LENGTH = 100;
const NEAR_MISS_KEYWORDS: ReadonlySet<string> = new Set(['sign', 'date', 'signature', 'signhere']);
// Other vendors' tags name the field kind in a later ":" part, as in
// Adobe Sign's {{Sig_es_:signer1:signature}}.
const NEAR_MISS_PARTS: ReadonlySet<string> = new Set(['signature', 'sign', 'date']);

type Tag = { readonly kind: FieldKind; readonly label: string | null };

// True when a and b differ by one inserted or deleted character, two
// neighbors swapped, or, with replace, one replaced character.
function isOneEditApart(a: string, b: string, replace: boolean): boolean {
  if (Math.abs(a.length - b.length) > 1) return false;
  let prefix = 0;
  while (prefix < a.length && a[prefix] === b[prefix]) prefix += 1;
  const swapped = `${a.slice(0, prefix)}${a.slice(prefix + 1, prefix + 2)}${a.slice(prefix, prefix + 1)}${a.slice(prefix + 2)}`;
  const restA = a.slice(prefix + 1);
  const restB = b.slice(prefix + 1);
  return swapped === b || (replace && restA === restB) || restA === b.slice(prefix) || a.slice(prefix) === restB;
}

// Nearly a tag (verify-07, V7-2): the keyword, in lower case without
// whitespace, digits, "_" or "-", is sign, date, signature or signhere,
// or one edit from sign, or one inserted, deleted or swapped letter from
// date; or any later ":" part, trimmed and in lower case, is signature,
// sign or date. So {{signature1}}, {{sign-here}}, {{dtae}}, {{dates}}
// and {{Dte_es_:signer1:date}} are refused, while {{signer_name}},
// {{date_of_birth}} and words one replaced letter from date, such as
// {{rate}}, {{data}} or {{Kate}}, are not (verify-08, V8-3).
function isNearMiss(inner: string): boolean {
  const [keyword = '', ...parts] = inner.split(':');
  const compact = keyword.replace(/[\s\d_-]+/gu, '').toLowerCase();
  if (NEAR_MISS_KEYWORDS.has(compact) || isOneEditApart(compact, 'sign', true) || isOneEditApart(compact, 'date', false)) return true;
  return parts.some((part) => NEAR_MISS_PARTS.has(part.trim().toLowerCase()));
}

// The label after "sign:", null without one, false when empty or too long.
function readLabel(text: string | undefined): string | null | false {
  if (text === undefined) return null;
  const label = text.replace(/\s+/gu, ' ').trim();
  return label.length >= 1 && label.length <= MAX_LABEL_LENGTH ? label : false;
}

function readTag(inner: string, closed: boolean): Tag | 'not_a_tag' | 'near_miss' {
  const [keywordText = '', ...rest] = inner.split(':');
  const keyword = keywordText.trim();
  const label = readLabel(rest.length === 0 ? undefined : rest.join(':'));
  if (closed && keyword === 'date' && label === null) return { kind: 'date', label: null };
  if (closed && keyword === 'sign' && label !== false) return { kind: 'sign', label };
  return isNearMiss(inner) ? 'near_miss' : 'not_a_tag';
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

// Adds a field, refusing the create once it would pass the cap, so no
// page makes us collect more than MAX_RESOLVED_FIELDS before failing.
function addField(fields: ResolvedField[], field: ResolvedField): void {
  if (fields.length >= MAX_RESOLVED_FIELDS) throw createParamError('ERR_INVALID_REQUEST', 'signature_fields');
  fields.push(field);
}

// One box per line of text[start, end), skipping lines that hold only
// whitespace; null when a line's runs carry no position.
function locateLines(page: PageLayout, start: number, end: number): Rect[] | null {
  const boxes: Rect[] = [];
  for (let from = start; from < end;) {
    const lineEnd = page.text.indexOf('\n', from);
    const to = lineEnd === -1 || lineEnd > end ? end : lineEnd;
    const box = page.text.slice(from, to).trim() === '' ? undefined : page.locate(from, to);
    if (box === null) return null;
    if (box !== undefined) boxes.push(box);
    from = to + 1;
  }
  return boxes;
}

function findTags(layout: PDFLayout, fields: ResolvedField[]): void {
  for (const [index, page] of layout.pages.entries()) {
    for (const match of page.text.matchAll(BRACED_PATTERN)) {
      const tag = readTag(match[1] ?? '', match[2] !== undefined);
      if (tag === 'not_a_tag') continue;
      const boxes = tag === 'near_miss' ? null : locateLines(page, match.index, match.index + match[0].length);
      const box = boxes?.[0];
      if (tag === 'near_miss' || boxes === null || box === undefined) throw createParamError('ERR_SIGNATURE_FIELD_NOT_FOUND', 'file');
      const size = FIELD_SIZE[tag.kind];
      const rect = fitToPage({ x: box.x, y: box.y, width: Math.max(box.width, size.width), height: Math.max(box.height, size.height) }, page);
      addField(fields, { ...rect, source: 'tag', ...tag, anchorText: null, page: index + 1, tagBoxes: boxes });
    }
  }
}

function buildAnchorPattern(anchor: string): RegExp {
  const escaped = anchor.trim().replace(/[.*+?^${}()|[\]\\]/gu, '\\$&');
  return new RegExp(escaped.replace(/\s+/gu, '[ \\t]+'), 'gu');
}

// Every occurrence of the anchor text gets a field, placed after the
// anchor on its baseline and moved by the offsets, as DocuSign does.
function findAnchor(layout: PDFLayout, fields: ResolvedField[], request: { readonly field: Extract<FieldInput, { anchor: string }>; readonly param: string }): void {
  const { field, param } = request;
  if (field.anchor.trim() === '') throw createParamError('ERR_INVALID_REQUEST', param);
  const pattern = buildAnchorPattern(field.anchor);
  const size = FIELD_SIZE[field.kind];
  const before = fields.length;
  for (const [index, page] of layout.pages.entries()) {
    for (const match of page.text.matchAll(pattern)) {
      const box = page.locate(match.index, match.index + match[0].length);
      if (box === null) throw createParamError('ERR_SIGNATURE_FIELD_NOT_FOUND', param);
      const rect = fitToPage({ x: box.x + box.width + field.offset_x, y: box.y + field.offset_y, ...size }, page);
      addField(fields, { ...rect, source: 'anchor', kind: field.kind, label: field.label ?? null, anchorText: field.anchor, page: index + 1, tagBoxes: [] });
    }
  }
  if (fields.length === before) throw createParamError('ERR_SIGNATURE_FIELD_NOT_FOUND', param);
}

function checkRect(layout: PDFLayout, field: Extract<FieldInput, { page: number }>, param: string): ResolvedField {
  const page = layout.pages[field.page - 1];
  if (page === undefined) throw createParamError('ERR_INVALID_REQUEST', `${param}.page`);
  if (field.x + field.width > page.width + EDGE_TOLERANCE) throw createParamError('ERR_INVALID_REQUEST', `${param}.width`);
  if (field.y + field.height > page.height + EDGE_TOLERANCE) throw createParamError('ERR_INVALID_REQUEST', `${param}.height`);
  return { ...fitToPage(field, page), source: 'rect', kind: field.kind, label: field.label ?? null, anchorText: null, page: field.page, tagBoxes: [] };
}

export function resolveSignatureFields(layout: PDFLayout, requested: readonly FieldInput[]): ResolvedField[] {
  const fields: ResolvedField[] = [];
  findTags(layout, fields);
  for (const [index, field] of requested.entries()) {
    const param = `signature_fields.${String(index)}`;
    if ('anchor' in field) findAnchor(layout, fields, { field, param: `${param}.anchor` });
    else addField(fields, checkRect(layout, field, param));
  }
  if (fields.length > 0) return fields;
  return [{ ...APPENDED_FIELD, source: 'appended', kind: 'sign', label: null, anchorText: null, page: layout.pages.length + 1, tagBoxes: [] }];
}
