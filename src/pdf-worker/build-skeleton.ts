// The skeleton (plan 0002, Revision: streaming upload and incremental
// stamping): from the survey's cross-reference view, a small PDF of what
// analysis reads on each page (its boxes and /Rotate, its content, and the
// fonts, forms and graphics states its resources name), with images
// stubbed and font programs dropped. It goes through inspectPDF and every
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
const RESOURCE_KINDS = ['Font', 'XObject', 'ExtGState'] as const;
// Keys analysis never reads: font programs and anything a page or font
// carries besides drawing.
const DROPPED_KEYS = new Set(['FontFile', 'FontFile2', 'FontFile3', 'CIDToGIDMap', 'Parent', 'Annots', 'AA', 'Thumb', 'Metadata', 'PieceInfo', 'B', 'SMask', 'Mask', 'OC', 'Group']);

function lookup(view: XrefView, value: PDFValue | undefined): PDFValue | undefined {
  let current = value;
  for (let hops = 0; isRefValue(current); hops += 1) {
    if (hops > 16) refuse('broken_structure');
    current = view.resolve(current.num)?.value ?? null;
  }
  return current;
}

function readBox(view: XrefView, value: PDFValue | undefined): number[] | null {
  const box = lookup(view, value);
  if (!isArrayValue(box) || box.length !== 4) return null;
  const numbers = box.map((entry) => lookup(view, entry));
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
function readRotate(view: XrefView, value: PDFValue | undefined): number {
  const rotate = lookup(view, value);
  if (typeof rotate !== 'number') return 0;
  if (!Number.isInteger(rotate) || rotate % 90 !== 0) return refuse('broken_structure');
  return ((rotate % 360) + 360) % 360;
}

function toPage(view: XrefView, node: { readonly ref: PDFRefValue; readonly dict: PDFDictValue }, inherited: Inherited): SurveyPage {
  const userUnit = lookup(view, node.dict.entries.get('UserUnit'));
  if (userUnit !== undefined && userUnit !== 1) refuse('user_unit');
  const mediaBox = readBox(view, inherited.mediaBox) ?? [0, 0, 612, 792];
  return { ...node, mediaBox, cropBox: readBox(view, inherited.cropBox), rotate: readRotate(view, inherited.rotate), resources: inherited.resources };
}

type Walk = { readonly view: XrefView; readonly pages: SurveyPage[]; readonly seen: Set<number> };

function resolveNode(walk: Walk, ref: PDFValue | undefined, depth: number): { readonly ref: PDFRefValue; readonly dict: PDFDictValue } {
  if (!isRefValue(ref) || depth > MAX_TREE_DEPTH || walk.seen.has(ref.num)) return refuse('broken_structure');
  walk.seen.add(ref.num);
  const dict = walk.view.resolve(ref.num)?.value;
  if (!isDictValue(dict)) return refuse('broken_structure');
  return { ref, dict };
}

function walkPages(walk: Walk, ref: PDFValue | undefined, at: { readonly inherited: Inherited; readonly depth: number }): void {
  const node = resolveNode(walk, ref, at.depth);
  const inherited = inherit(node.dict, at.inherited);
  const kids = lookup(walk.view, node.dict.entries.get('Kids'));
  if (isNameValue(node.dict.entries.get('Type'), 'Pages') || kids !== undefined) {
    if (!isArrayValue(kids)) return refuse('broken_structure');
    for (const kid of kids) walkPages(walk, kid, { inherited, depth: at.depth + 1 });
    return undefined;
  }
  if (walk.pages.length >= MAX_PDF_PAGES) throw createParamError('ERR_PDF_TOO_MANY_PAGES', PDF_PARAM);
  walk.pages.push(toPage(walk.view, node, inherited));
  return undefined;
}

function readRootRefs(view: XrefView): PDFRefValue[] {
  const roots = view.trailers.map((trailer) => trailer.entries.get('Root')).filter(isRefValue);
  if (roots.length === 0) refuse('broken_structure');
  return roots;
}

function readPages(view: XrefView): SurveyPage[] {
  const [root] = readRootRefs(view);
  const catalog = lookup(view, root);
  if (!isDictValue(catalog)) return refuse('broken_structure');
  const walk: Walk = { view, pages: [], seen: new Set() };
  walkPages(walk, catalog.entries.get('Pages'), { inherited: {}, depth: 0 });
  if (walk.pages.length === 0) throw createParamError('ERR_PDF_UNPROCESSABLE', PDF_PARAM);
  return walk.pages;
}

// ---- the skeleton PDF ----

// A stream's role comes from where it is referenced, never from its own
// dictionary: viewers draw whatever /Contents names as content, whatever
// its /Subtype says, and draw an XObject by its /Subtype (verify-21,
// V21-1). Only an XObject that says it is an image is stubbed; every other
// stream the skeleton needs must have been kept whole by the survey.
type Role = 'any' | 'resources' | 'state_map' | 'graphics_state' | 'xobject_map' | 'xobject';
type Writer = {
  readonly view: XrefView;
  readonly parts: Uint8Array[];
  size: number;
  readonly offsets: Map<number, number>;
  readonly numbers: Map<number, number>;
  readonly queue: { readonly ref: PDFRefValue; readonly role: Role }[];
  // Original numbers reached as an XObject, and reached any other way.
  readonly asXObject: Set<number>;
  readonly asOther: Set<number>;
  next: number;
};

function put(writer: Writer, part: string | Uint8Array): void {
  const bytes = typeof part === 'string' ? Uint8Array.from(part, (character) => character.charCodeAt(0) & 0xff) : part;
  writer.parts.push(bytes);
  writer.size += bytes.length;
  if (writer.size > MAX_REWRITE_PDF_BYTES) refuse('too_complex');
}

function renumber(writer: Writer, ref: PDFRefValue, role: Role): PDFRefValue {
  // One object reached both as an XObject and as anything else would be
  // written once, in one role: refused, since a viewer uses it in both.
  (role === 'xobject' ? writer.asXObject : writer.asOther).add(ref.num);
  if (writer.asXObject.has(ref.num) && writer.asOther.has(ref.num)) refuse('too_complex');
  let num = writer.numbers.get(ref.num);
  if (num === undefined) {
    num = writer.next;
    writer.next += 1;
    writer.numbers.set(ref.num, num);
    writer.queue.push({ ref, role });
  }
  return { kind: 'ref', num, gen: 0 };
}

function rewriteDict(writer: Writer, dict: PDFDictValue, role: Role): PDFDictValue {
  const entries = new Map<string, PDFValue>();
  for (const [key, entry] of dict.entries) {
    if (DROPPED_KEYS.has(key)) continue;
    if (role === 'resources' && !RESOURCE_KINDS.some((kind) => kind === key)) continue;
    if (role === 'graphics_state' && key !== 'Font' && key !== 'Type') continue;
    entries.set(key, rewriteValue(writer, entry, childRole(role, key)));
  }
  return { kind: 'dict', entries };
}

// A /Resources dict anywhere is cut to what analysis reads; each entry of
// its /ExtGState map keeps only /Font.
function childRole(role: Role, key: string): Role {
  if (key === 'Resources') return 'resources';
  if (role === 'resources' && key === 'ExtGState') return 'state_map';
  if (role === 'resources' && key === 'XObject') return 'xobject_map';
  if (role === 'xobject_map') return 'xobject';
  return role === 'state_map' ? 'graphics_state' : 'any';
}

function rewriteValue(writer: Writer, value: PDFValue, role: Role): PDFValue {
  if (isRefValue(value)) return renumber(writer, value, role);
  if (isArrayValue(value)) return value.map((entry) => rewriteValue(writer, entry, role));
  if (isDictValue(value)) return rewriteDict(writer, value, role);
  return value;
}

const IMAGE_STUB = '<</Type /XObject /Subtype /Image /Width 1 /Height 1 /ColorSpace /DeviceGray /BitsPerComponent 8 /Length 1>>\nstream\n\x80\nendstream';

function writeQueued(writer: Writer, queued: { readonly ref: PDFRefValue; readonly role: Role }): void {
  const num = writer.numbers.get(queued.ref.num) ?? 0;
  const resolved = writer.view.resolve(queued.ref.num);
  writer.offsets.set(num, writer.size);
  put(writer, `${num} 0 obj\n`);
  if (resolved === null || resolved.stream === null) {
    put(writer, `${formatPDFValue(rewriteValue(writer, resolved?.value ?? null, queued.role))}\nendobj\n`);
    return;
  }
  if (queued.role === 'xobject' && isNameValue(resolved.stream.dict.entries.get('Subtype'), 'Image')) {
    put(writer, `${IMAGE_STUB}\nendobj\n`);
    return;
  }
  if (resolved.stream.data === null) refuse('too_complex');
  const dict = rewriteDict(writer, resolved.stream.dict, 'any');
  dict.entries.set('Length', resolved.stream.data.length);
  put(writer, `${formatPDFValue(dict)}\nstream\n`);
  put(writer, resolved.stream.data);
  put(writer, '\nendstream\nendobj\n');
}

function writePageDict(writer: Writer, page: SurveyPage): string {
  const entries = new Map<string, PDFValue>([['Type', { kind: 'name', name: 'Page' }], ['Parent', { kind: 'ref', num: 2, gen: 0 }], ['MediaBox', page.mediaBox]]);
  if (page.cropBox !== null) entries.set('CropBox', page.cropBox);
  if (page.rotate !== 0) entries.set('Rotate', page.rotate);
  if (page.resources !== undefined) entries.set('Resources', rewriteValue(writer, page.resources, 'resources'));
  const contents = page.dict.entries.get('Contents');
  if (contents !== undefined) entries.set('Contents', rewriteValue(writer, contents, 'any'));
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

function writeSkeleton(view: XrefView, pages: readonly SurveyPage[]): Uint8Array {
  const writer: Writer = { view, parts: [], size: 0, offsets: new Map(), numbers: new Map(), queue: [], asXObject: new Set(), asOther: new Set(), next: 3 + pages.length };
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

function readContents(view: XrefView, page: SurveyPage): [number, number][] {
  const contents = page.dict.entries.get('Contents');
  if (contents === undefined) return [];
  const listed = isRefValue(contents) && view.resolve(contents.num)?.stream === null ? lookup(view, contents) : contents;
  const refs = isArrayValue(listed) ? listed : [listed];
  return refs.map((ref) => {
    if (!isRefValue(ref) || (view.resolve(ref.num)?.stream ?? null) === null) return refuse('broken_structure');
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

function toPageMapEntry(view: XrefView, page: SurveyPage): SkeletonPage {
  const resolved = lookup(view, page.resources);
  const resources = isDictValue(resolved) ? resolved : null;
  if (page.resources !== undefined && resources === null) refuse('broken_structure');
  const xobjectValue = lookup(view, resources?.entries.get('XObject'));
  const xobjects = isDictValue(xobjectValue) ? xobjectValue : null;
  const group = page.dict.entries.get('Group');
  return {
    ref: [page.ref.num, page.ref.gen], mediaBox: page.mediaBox, cropBox: page.cropBox, rotate: page.rotate,
    group: group === undefined ? null : formatPDFValue(group),
    resources: formatEntries(resources, 'XObject'), xobjects: formatEntries(xobjects, null), stampName: pickStampName(xobjects),
    contents: readContents(view, page), guards: { surplus: 0, open: 0 },
  };
}

function buildPageMap(view: XrefView, pages: readonly SurveyPage[]): SkeletonPageMap {
  const roots = readRootRefs(view).map((ref): [number, number] => [ref.num, ref.gen]);
  if (roots.some(([num]) => pages.some((page) => page.ref.num === num))) refuse('broken_structure');
  const id = view.trailers[0]?.entries.get('ID');
  return {
    size: view.size, startxref: view.startxref, lastKind: view.lastKind, nextObject: view.nextObject, roots,
    id: id === undefined ? null : formatPDFValue(id), pages: pages.map((page) => toPageMapEntry(view, page)),
  };
}

export function buildSkeleton(view: XrefView): SkeletonResult {
  try {
    const pages = readPages(view);
    const pageMap = buildPageMap(view, pages);
    return { skeleton: { bytes: writeSkeleton(view, pages), pageMap } };
  } catch (error) {
    if (isRefusal(error)) return { reason: error[SKELETON_REFUSED] };
    throw error;
  }
}

