// The skeleton (plan 0002, Revision: streaming upload and incremental
// stamping): from the survey's cross-reference view, a small PDF of what
// analysis reads on each page (its boxes and /Rotate, its content, and the
// fonts, forms, graphics states, patterns and shadings its resources
// name), with images stubbed and font programs dropped. Every object it
// walks has one role (assign-skeleton-roles.ts), and every reference it
// needs resolves, or the file goes to the rewrite. It goes through inspectPDF and every
// cap there, so pdfjs and our corner interpreter only ever read it. Next
// to it, the page map: what the tail writer needs to override each page
// in place, which is the caller's own objects by reference.
import { createParamError } from '@/errors/app-error';
import { MAX_PDF_PAGES, MAX_REWRITE_PDF_BYTES } from '@/files/files-shared';
import { PDF_PARAM, type SkeletonPage, type SkeletonPageMap } from '@/pdf-worker/pdf-worker-contract';
import {
  formatPDFValue, isArrayValue, isDictValue, isNameValue, isRefValue, type PDFDictValue, type PDFRefValue, type PDFValue,
} from '@/pdf-worker/read-pdf-object';
import type { RewriteReason } from '@/pdf-worker/pdf-worker-contract';
import { acceptsShape, assignChildRole, assignElementRole, type SkeletonRole, type ValueShape } from '@/pdf-worker/assign-skeleton-roles';
import { inflateBounded } from '@/pdf-worker/decode-stream-bounded';
import { MAX_PAGE_CONTENT_BYTES } from '@/pdf-worker/measure-content-streams';
import type { SurveyStream } from '@/pdf-worker/survey-pdf-stream';
import type { XrefView } from '@/pdf-worker/survey-xref-view';

type SurveyPage = {
  readonly ref: PDFRefValue;
  readonly dict: PDFDictValue;
  readonly mediaBox: number[];
  readonly cropBox: number[] | null;
  readonly rotate: number;
  readonly resources: PDFValue | undefined;
};

export type Skeleton = { readonly bytes: Uint8Array; readonly pageMap: SkeletonPageMap };
export type SkeletonResult = { readonly skeleton: Skeleton } | { readonly reason: RewriteReason };

const SKELETON_REFUSED = Symbol('skeleton-refused');
type Refusal = { readonly [SKELETON_REFUSED]: RewriteReason };

function refuse(reason: RewriteReason): never {
  const refusal: Refusal = { [SKELETON_REFUSED]: reason };
  // eslint-disable-next-line @typescript-eslint/only-throw-error -- a private sentinel, caught by buildSkeleton
  throw refusal;
}

function isRefusal(error: unknown): error is Refusal {
  return typeof error === 'object' && error !== null && SKELETON_REFUSED in error;
}

const MAX_TREE_DEPTH = 32;
// Content a viewer draws that analysis does not read (tiling pattern
// cells and soft mask groups, which run in their own graphics state, and
// the forms and glyphs they reach), charged as page content is:
// at most this much decoded in one, and the document cap in all.
const MAX_SIDE_CONTENT_BYTES = MAX_PAGE_CONTENT_BYTES;
const MAX_SIDE_CONTENT_TOTAL_BYTES = 4 * MAX_PAGE_CONTENT_BYTES;

type Resolved = { readonly gen: number; readonly value: PDFValue; readonly stream: SurveyStream | null };

// The roles given so far, by original object number, shared by the page
// walk, the page map and the skeleton writer.
type Claims = { readonly view: XrefView; readonly roles: Map<number, SkeletonRole> };

function shapeOf(value: PDFValue, stream: SurveyStream | null): ValueShape {
  if (stream !== null) return 'stream';
  if (isDictValue(value)) return 'dict';
  return isArrayValue(value) ? 'array' : 'scalar';
}

// A reference the walk needs, as the view resolves it. A reference the
// view cannot resolve, to another reference, or naming another generation
// is one a viewer may resolve differently (verify-23, V23-2): never null.
function resolveRef(claims: Claims, ref: PDFRefValue): Resolved {
  const resolved = claims.view.resolve(ref.num);
  if (resolved === null || isRefValue(resolved.value) || resolved.gen !== ref.gen) return refuse('broken_structure');
  return resolved;
}

// Gives the object its one role: a second, different role is refused.
function record(claims: Claims, num: number, at: { readonly role: SkeletonRole; readonly shape: ValueShape }): void {
  if (!acceptsShape(at.role, at.shape)) refuse('broken_structure');
  if (at.shape === 'scalar') return;
  const known = claims.roles.get(num);
  if (known !== undefined && known !== at.role) refuse('too_complex');
  claims.roles.set(num, at.role);
}

// /Contents names one stream or an array of them.
function settleRole(role: SkeletonRole, shape: ValueShape): SkeletonRole {
  return role === 'contents' && shape === 'stream' ? 'content' : role;
}

function claim(claims: Claims, ref: PDFRefValue, role: SkeletonRole): { readonly resolved: Resolved; readonly role: SkeletonRole } {
  const resolved = resolveRef(claims, ref);
  const shape = shapeOf(resolved.value, resolved.stream);
  const settled = settleRole(role, shape);
  record(claims, ref.num, { role: settled, shape });
  return { resolved, role: settled };
}

function lookup(claims: Claims, value: PDFValue | undefined, role: SkeletonRole): PDFValue | undefined {
  if (value === undefined) return undefined;
  if (isRefValue(value)) return claim(claims, value, role).resolved.value;
  if (!acceptsShape(settleRole(role, shapeOf(value, null)), shapeOf(value, null))) refuse('broken_structure');
  return value;
}

function readBox(claims: Claims, value: PDFValue | undefined): number[] | null {
  const box = lookup(claims, value, 'value');
  if (!isArrayValue(box) || box.length !== 4) return null;
  const numbers = box.map((entry) => lookup(claims, entry, 'value'));
  return numbers.every((entry) => typeof entry === 'number') ? numbers.filter((entry) => typeof entry === 'number') : null;
}

type Inherited = { readonly mediaBox?: PDFValue; readonly cropBox?: PDFValue; readonly rotate?: PDFValue; readonly resources?: PDFValue };

function inherit(dict: PDFDictValue, from: Inherited): Inherited {
  const pick = (key: string, fallback: PDFValue | undefined) => dict.entries.get(key) ?? fallback;
  const picked = { mediaBox: pick('MediaBox', from.mediaBox), cropBox: pick('CropBox', from.cropBox), rotate: pick('Rotate', from.rotate), resources: pick('Resources', from.resources) };
  return Object.fromEntries(Object.entries(picked).filter(([, entry]) => entry !== undefined));
}

// pdf.js and poppler show a /Rotate that is not a multiple of 90 at 0
// degrees, PDFium turns it by whole quarters (verify-21, V21-7): such a
// page goes to the rewrite. Multiples of 90 all agree, written back as 0,
// 90, 180 or 270.
function readRotate(claims: Claims, value: PDFValue | undefined): number {
  const rotate = lookup(claims, value, 'value');
  if (typeof rotate !== 'number') return 0;
  if (!Number.isInteger(rotate) || rotate % 90 !== 0) return refuse('broken_structure');
  return ((rotate % 360) + 360) % 360;
}

function toPage(claims: Claims, node: { readonly ref: PDFRefValue; readonly dict: PDFDictValue }, inherited: Inherited): SurveyPage {
  const userUnit = lookup(claims, node.dict.entries.get('UserUnit'), 'value');
  if (userUnit !== undefined && userUnit !== 1) refuse('user_unit');
  const mediaBox = readBox(claims, inherited.mediaBox) ?? [0, 0, 612, 792];
  return { ...node, mediaBox, cropBox: readBox(claims, inherited.cropBox), rotate: readRotate(claims, inherited.rotate), resources: inherited.resources };
}

type Walk = { readonly claims: Claims; readonly pages: SurveyPage[]; readonly seen: Set<number> };

function resolveNode(walk: Walk, ref: PDFValue | undefined, depth: number): { readonly ref: PDFRefValue; readonly dict: PDFDictValue } {
  if (!isRefValue(ref) || depth > MAX_TREE_DEPTH || walk.seen.has(ref.num)) return refuse('broken_structure');
  walk.seen.add(ref.num);
  const { value } = resolveRef(walk.claims, ref);
  if (!isDictValue(value)) return refuse('broken_structure');
  return { ref, dict: value };
}

function walkPages(walk: Walk, ref: PDFValue | undefined, at: { readonly inherited: Inherited; readonly depth: number }): void {
  const node = resolveNode(walk, ref, at.depth);
  const inherited = inherit(node.dict, at.inherited);
  const listed = node.dict.entries.get('Kids');
  if (isNameValue(node.dict.entries.get('Type'), 'Pages') || listed !== undefined) {
    record(walk.claims, node.ref.num, { role: 'page_tree', shape: 'dict' });
    const kids = lookup(walk.claims, listed, 'kids');
    if (!isArrayValue(kids)) return refuse('broken_structure');
    for (const kid of kids) walkPages(walk, kid, { inherited, depth: at.depth + 1 });
    return undefined;
  }
  record(walk.claims, node.ref.num, { role: 'page', shape: 'dict' });
  if (walk.pages.length >= MAX_PDF_PAGES) throw createParamError('ERR_PDF_TOO_MANY_PAGES', PDF_PARAM);
  walk.pages.push(toPage(walk.claims, node, inherited));
  return undefined;
}

// The newest trailer names the catalog; survey-xref-view.ts has checked
// that every /Root is a reference.
function readRootRefs(view: XrefView): PDFRefValue[] {
  const roots = view.trailers.map((trailer) => trailer.entries.get('Root')).filter(isRefValue);
  if (roots.length === 0) refuse('broken_structure');
  return roots;
}

function readPages(claims: Claims): SurveyPage[] {
  const [root] = readRootRefs(claims.view);
  const catalog = lookup(claims, root, 'catalog');
  if (!isDictValue(catalog)) return refuse('broken_structure');
  const walk: Walk = { claims, pages: [], seen: new Set() };
  walkPages(walk, catalog.entries.get('Pages'), { inherited: {}, depth: 0 });
  if (walk.pages.length === 0) throw createParamError('ERR_PDF_UNPROCESSABLE', PDF_PARAM);
  return walk.pages;
}

// ---- the skeleton PDF ----

// Each object is written once, in its one role (assign-skeleton-roles.ts).
// Only an XObject that says it is an image is stubbed; every other stream
// the skeleton needs must have been kept whole by the survey. side: first
// reached from a tiling pattern or a soft mask group, or from what they
// reach, which page-content analysis does not measure.
type Queued = { readonly ref: PDFRefValue; readonly role: SkeletonRole; readonly side: boolean };
type Writer = {
  readonly claims: Claims;
  readonly parts: Uint8Array[];
  size: number;
  readonly offsets: Map<number, number>;
  readonly numbers: Map<number, number>;
  readonly queue: Queued[];
  sideContent: number;
  // Whether the object being written is side content.
  side: boolean;
  next: number;
};

function put(writer: Writer, part: string | Uint8Array): void {
  const bytes = typeof part === 'string' ? Uint8Array.from(part, (character) => character.charCodeAt(0) & 0xff) : part;
  writer.parts.push(bytes);
  writer.size += bytes.length;
  if (writer.size > MAX_REWRITE_PDF_BYTES) refuse('too_complex');
}

function renumber(writer: Writer, ref: PDFRefValue, role: SkeletonRole): PDFRefValue {
  const claimed = claim(writer.claims, ref, role);
  let num = writer.numbers.get(ref.num);
  if (num === undefined) {
    num = writer.next;
    writer.next += 1;
    writer.numbers.set(ref.num, num);
    writer.queue.push({ ref, role: claimed.role, side: writer.side });
  }
  return { kind: 'ref', num, gen: 0 };
}

function rewriteDict(writer: Writer, dict: PDFDictValue, role: SkeletonRole): PDFDictValue {
  const entries = new Map<string, PDFValue>();
  for (const [key, entry] of dict.entries) {
    const child = assignChildRole(role, key);
    if (child !== null) entries.set(key, rewriteValue(writer, entry, child));
  }
  return { kind: 'dict', entries };
}

function rewriteValue(writer: Writer, value: PDFValue, role: SkeletonRole): PDFValue {
  if (isRefValue(value)) return renumber(writer, value, role);
  const shape = shapeOf(value, null);
  if (!acceptsShape(role, shape)) refuse('broken_structure');
  if (isArrayValue(value)) {
    return value.map((entry, index) => {
      const element = assignElementRole(role, index);
      return element === null ? refuse('broken_structure') : rewriteValue(writer, entry, element);
    });
  }
  if (isDictValue(value)) return rewriteDict(writer, value, role);
  return value;
}

const IMAGE_STUB = '<</Type /XObject /Subtype /Image /Width 1 /Height 1 /ColorSpace /DeviceGray /BitsPerComponent 8 /Length 1>>\nstream\n\x80\nendstream';

// A tiling pattern's cell or a soft mask's group, and any form or Type 3
// glyph first reached from one (verify-24, V24-3): decoded under the side
// content caps. Only Flate (or no filter) is decoded here; anything else
// goes to the rewrite.
function chargeSideContent(writer: Writer, stream: SurveyStream & { readonly data: Uint8Array }): void {
  const filter = stream.dict.entries.get('Filter');
  const filters = isArrayValue(filter) ? filter : [filter];
  let decoded = stream.data.length;
  if (filter !== undefined) {
    if (filters.length !== 1 || !isNameValue(filters[0], 'FlateDecode')) refuse('too_complex');
    try {
      decoded = inflateBounded(stream.data, MAX_SIDE_CONTENT_BYTES).length;
    } catch {
      refuse('too_complex');
    }
  }
  writer.sideContent += decoded;
  if (decoded > MAX_SIDE_CONTENT_BYTES || writer.sideContent > MAX_SIDE_CONTENT_TOTAL_BYTES) refuse('too_complex');
}

function writeStream(writer: Writer, queued: Queued, stream: SurveyStream): void {
  const { role } = queued;
  if (role === 'xobject') {
    const subtype = stream.dict.entries.get('Subtype');
    if (isNameValue(subtype, 'Image')) {
      put(writer, `${IMAGE_STUB}\nendobj\n`);
      return;
    }
    // pdf.js draws nothing for any other subtype; the rewrite drops it.
    if (!isNameValue(subtype, 'Form')) refuse('too_complex');
  }
  const { data } = stream;
  if (data === null) return refuse('too_complex');
  if (writer.side) chargeSideContent(writer, { ...stream, data });
  const dict = rewriteDict(writer, stream.dict, role);
  dict.entries.set('Length', data.length);
  put(writer, `${formatPDFValue(dict)}\nstream\n`);
  put(writer, data);
  put(writer, '\nendstream\nendobj\n');
}

function writeQueued(writer: Writer, queued: Queued): void {
  const num = writer.numbers.get(queued.ref.num) ?? 0;
  const resolved = resolveRef(writer.claims, queued.ref);
  writer.side = queued.side || queued.role === 'pattern' || queued.role === 'mask_group';
  writer.offsets.set(num, writer.size);
  put(writer, `${num} 0 obj\n`);
  if (resolved.stream === null) {
    put(writer, `${formatPDFValue(rewriteValue(writer, resolved.value, queued.role))}\nendobj\n`);
    return;
  }
  writeStream(writer, queued, resolved.stream);
}

function writePageDict(writer: Writer, page: SurveyPage): string {
  const entries = new Map<string, PDFValue>([['Type', { kind: 'name', name: 'Page' }], ['Parent', { kind: 'ref', num: 2, gen: 0 }], ['MediaBox', page.mediaBox]]);
  if (page.cropBox !== null) entries.set('CropBox', page.cropBox);
  if (page.rotate !== 0) entries.set('Rotate', page.rotate);
  if (page.resources !== undefined) entries.set('Resources', rewriteValue(writer, page.resources, 'resources'));
  const contents = page.dict.entries.get('Contents');
  if (contents !== undefined) entries.set('Contents', rewriteValue(writer, contents, 'contents'));
  return formatPDFValue({ kind: 'dict', entries });
}

function joinParts(parts: readonly Uint8Array[], size: number): Uint8Array {
  const bytes = new Uint8Array(size);
  let at = 0;
  for (const part of parts) {
    bytes.set(part, at);
    at += part.length;
  }
  return bytes;
}

function writeSkeleton(claims: Claims, pages: readonly SurveyPage[]): Uint8Array {
  const writer: Writer = { claims, parts: [], size: 0, offsets: new Map(), numbers: new Map(), queue: [], sideContent: 0, side: false, next: 3 + pages.length };
  put(writer, '%PDF-1.7\n');
  const pageDicts = pages.map((page) => writePageDict(writer, page));
  pageDicts.forEach((dict, index) => {
    writer.offsets.set(3 + index, writer.size);
    put(writer, `${3 + index} 0 obj\n${dict}\nendobj\n`);
  });
  for (let queued = writer.queue.shift(); queued !== undefined; queued = writer.queue.shift()) writeQueued(writer, queued);
  writer.offsets.set(1, writer.size);
  put(writer, '1 0 obj\n<</Type /Catalog /Pages 2 0 R>>\nendobj\n');
  writer.offsets.set(2, writer.size);
  put(writer, `2 0 obj\n<</Type /Pages /Count ${pages.length} /Kids [${pages.map((_, index) => `${3 + index} 0 R`).join(' ')}]>>\nendobj\n`);
  const xrefAt = writer.size;
  const rows = Array.from({ length: writer.next - 1 }, (_, index) => {
    const offset = writer.offsets.get(index + 1);
    return offset === undefined ? '0000000000 65535 f \n' : `${String(offset).padStart(10, '0')} 00000 n \n`;
  });
  put(writer, `xref\n0 ${writer.next}\n0000000000 65535 f \n${rows.join('')}trailer\n<</Size ${writer.next} /Root 1 0 R>>\nstartxref\n${xrefAt}\n%%EOF\n`);
  return joinParts(writer.parts, writer.size);
}

// ---- the page map ----

function readContents(claims: Claims, page: SurveyPage): [number, number][] {
  const contents = page.dict.entries.get('Contents');
  if (contents === undefined) return [];
  const listed = isRefValue(contents) && claim(claims, contents, 'contents').role === 'contents' ? lookup(claims, contents, 'contents') : contents;
  const refs = isArrayValue(listed) ? listed : [listed];
  return refs.map((ref) => {
    if (!isRefValue(ref)) return refuse('broken_structure');
    claim(claims, ref, 'content');
    return [ref.num, ref.gen];
  });
}

function formatEntries(dict: PDFDictValue | null, skip: string | null): string {
  if (dict === null) return '';
  return [...dict.entries].filter(([key]) => key !== skip).map(([key, entry]) => formatPDFValue({ kind: 'dict', entries: new Map([[key, entry]]) }).slice(2, -2)).join(' ');
}

function pickStampName(xobjects: PDFDictValue | null): string {
  let name = 'PfpStamp';
  for (let suffix = 1; xobjects?.entries.has(name) === true; suffix += 1) name = `PfpStamp${suffix}`;
  return name;
}

function toPageMapEntry(claims: Claims, page: SurveyPage): SkeletonPage {
  const resolved = lookup(claims, page.resources, 'resources');
  const resources = isDictValue(resolved) ? resolved : null;
  if (page.resources !== undefined && resources === null) refuse('broken_structure');
  const xobjectValue = lookup(claims, resources?.entries.get('XObject'), 'xobject_map');
  const xobjects = isDictValue(xobjectValue) ? xobjectValue : null;
  const group = page.dict.entries.get('Group');
  return {
    ref: [page.ref.num, page.ref.gen], mediaBox: page.mediaBox, cropBox: page.cropBox, rotate: page.rotate,
    group: group === undefined ? null : formatPDFValue(group),
    resources: formatEntries(resources, 'XObject'), xobjects: formatEntries(xobjects, null), stampName: pickStampName(xobjects),
    contents: readContents(claims, page), surplus: 0,
  };
}

function buildPageMap(claims: Claims, pages: readonly SurveyPage[]): SkeletonPageMap {
  const { view } = claims;
  const roots = readRootRefs(view).map((ref): [number, number] => [ref.num, ref.gen]);
  if (roots.some(([num]) => pages.some((page) => page.ref.num === num))) refuse('broken_structure');
  const id = view.trailers[0]?.entries.get('ID');
  return {
    size: view.size, startxref: view.startxref, lastKind: view.lastKind, nextObject: view.nextObject, roots,
    id: id === undefined ? null : formatPDFValue(id), pages: pages.map((page) => toPageMapEntry(claims, page)),
  };
}

export function buildSkeleton(view: XrefView): SkeletonResult {
  try {
    const claims: Claims = { view, roles: new Map() };
    const pages = readPages(claims);
    const pageMap = buildPageMap(claims, pages);
    return { skeleton: { bytes: writeSkeleton(claims, pages), pageMap } };
  } catch (error) {
    if (isRefusal(error)) return { reason: error[SKELETON_REFUSED] };
    throw error;
  }
}

