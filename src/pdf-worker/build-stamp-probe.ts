// The probe pdf.js runs to see where our stamp would be drawn (plan 0002,
// Revision: streaming upload and incremental stamping, Security analysis,
// item 4; verify-25). Verify-21 to verify-25 found, round after round,
// that our own reading of the caller's content disagreed with pdf.js's
// (inline images, repeated forms and glyphs), so the states pdf.js pops
// are no longer predicted: pdf.js runs this probe, and check-stamp-order.ts
// reads its operator list.
//
// Each page of the probe is the stamped page's own scaffold: q, then
// PROBE_PUSHES more q, the caller's page content in a form (/PfpPage, as
// the tail and the full rewrite draw it), the restores, and then, where
// the stamp goes, a marker: a transform and a line width no caller can
// guess. The page's content and every stream pdf.js runs in the page's
// graphics state stack (forms, soft mask groups, Type 3 glyphs, tiling
// pattern cells) end with a sentinel line width, also unguessable, so the
// check can tell that pdf.js read each one to its end: a resource the
// skeleton dropped (a function, a color space) can stop pdf.js inside a
// stream, and the restores after that point would then go unseen.
//
// What pdf.js could spend unbounded work on is kept out, since it now
// reads the caller's content as sent, not the analysis copy. The copy
// follows the skeleton's role schema (assign-skeleton-roles.ts): a value
// is copied in the role a viewer uses it in, never by its key's name
// alone (verify-26, V26-1: a form named /ToUnicode is a form). Only
// streams pdf.js runs as content (forms, soft mask groups, Type 3
// glyphs, tiling pattern cells) carry the caller's bytes, decoded under
// the page content caps and charged (measure-content-streams.ts) before
// pdf.js runs. Every other stream is a data stream (images, font
// programs, functions, ICC profiles, a mesh shading's data) and is
// written empty: none moves a graphics state, and pdf.js parsed a 32 MiB
// mesh into gigabytes (V26-3). An image XObject becomes an empty form
// with the sentinel instead (copyImage; verify-30, V30-2; verify-31,
// V31-1). A font loses its descriptor
// (which holds the font programs), /ToUnicode and /CIDToGIDMap, and a
// CMap becomes /Identity-H: glyph shapes and codes move no graphics
// state, and with no descriptor pdf.js never makes one font an alias of
// another, so every Type 3 font the probe sets is loaded with its own
// glyphs and resources. A font also loses the arrays pdf.js reads again
// for each font that names them, but for those of a Type 3 font, which
// the graph charges (isDroppedFontKey; verify-30, V30-1). As the
// skeleton, resources keep only what is drawn (no
// colour spaces, which pdf.js reads as gray when missing), and graphics
// states and soft masks only their font and soft mask.
//
// Missing colour spaces change which tiling cells pdf.js builds in the
// flow of a page (verify-27, V27-1), so after the caller's pages the
// probe has pages that select every cell of the execution graph
// (build-execution-graph.ts) once, under resources pdf.js builds it with
// (addCellPages), and the check walks each cell from there. The graph is
// built here, once, and is what check-stamp-order.ts charges and applies
// the Type 3 context rule to (verify-28).
import { PDFArray, PDFDict, PDFDocument, PDFName, PDFRawStream, PDFRef, type PDFContext, type PDFObject } from 'pdf-lib';
import { assignDrawnRole, assignElementRole, isClosedRole, type SkeletonRole } from '@/pdf-worker/assign-skeleton-roles';
import { decodeStreamBounded } from '@/pdf-worker/decode-stream-bounded';
import { addCellPage, buildExecutionGraph, listPageRoots, type ExecutionGraph, type GraphNode } from '@/pdf-worker/build-execution-graph';
import { MAX_PAGE_CONTENT_BYTES, measureCellBytes, type ContentCaps } from '@/pdf-worker/measure-content-streams';
import { readPageFrame, type Matrix } from '@/pdf-worker/page-frame';
import { MAX_SURPLUS_RESTORES } from '@/pdf-worker/pdf-worker-contract';
import { readDecodedContent } from '@/pdf-worker/read-form-content';

// As many as the tail may push, so pdf.js's canvas never runs out of
// states to pop within the limit.
export const PROBE_PUSHES = MAX_SURPLUS_RESTORES;
// Where the marker is drawn: our own transform, which only a restore of
// every state the caller popped into leaves exact.
export const PROBE_MARKER_MATRIX: Matrix = [2, 0, 0, 3, 5, 7];
export const PROBE_FORM_NAME = 'PfpPage';
// Content decoded for the probe in all, drawn or not: page content and
// side content caps together (build-skeleton.ts,
// measure-content-streams.ts). What pdf.js will run of it is charged
// separately, and less, in check-stamp-order.ts.
const MAX_PROBE_CONTENT_BYTES = 8 * MAX_PAGE_CONTENT_BYTES;

// What pdf.js may turn into operator lists here, charged before it runs
// (measure-content-streams.ts). A page's content, with every form it
// draws and every tiling pattern cell it reaches: pdf.js keeps about 540
// bytes of heap per operator, and a page of short path operators is one
// operator per 14 bytes, so 4 MiB of it held 157 MB, past the Worker's
// 128 MB. 1 MiB holds at most about 40 MB per page, and each page's list
// is let go before the next (check-stamp-order.ts). Real pages measured
// 2 to 520 KB.
// heldOperators: Type 3 glyph lists pdf.js keeps for the whole document,
// and in the in-process worker twice, so their operators count twice,
// with those of the largest page. In 128 MB of heap, glyph procedures and
// a page of path operators passed at 219,000 and 110,000 operators, or
// 110,000 and 219,000, and failed at 219,000 and 219,000, or 329,000 of
// glyphs alone (verify-26). The densest real page found has 28,000
// operators; matplotlib's Type 3 fonts for 30 pages about 1,000.
// operators: in the whole probe, every page, form, cell and glyph
// together, counted from the content before pdf.js reads it. CPU follows
// the operators, about 2.5 seconds a million whether text or paths
// (verify-26, V26-3: 16 pages of 1000 KiB of path operators, 3.5 million,
// took 8.7 s). The densest real file found, 30 pages of contract text,
// has about 0.9 million.
export const PROBE_CAPS: ContentCaps = { pageBytes: 1024 * 1024, operators: 1_500_000, heldOperators: 500_000 };

// pageCount: the caller's pages, each a probe page; the pages after them
// select every tiling cell (addCellPages). graph: every stream pdf.js
// runs in the probe, cell pages included.
export type StampProbe = { readonly document: PDFDocument; readonly sentinel: number; readonly marker: number; readonly pageCount: number; readonly graph: ExecutionGraph };

const PROBE_REFUSED = Symbol('probe-refused');

function refuseProbe(): never {
  // eslint-disable-next-line @typescript-eslint/only-throw-error -- a private sentinel, caught by checkStampOrder
  throw PROBE_REFUSED;
}

type Copy = {
  readonly source: PDFContext;
  readonly target: PDFContext;
  readonly refs: Map<string, PDFRef>;
  readonly queue: { readonly from: PDFRef; readonly to: PDFRef; readonly role: SkeletonRole }[];
  readonly ending: Uint8Array;
  decoded: number;
  // The one form every image XObject becomes (copyImage).
  imageForm: PDFRef | undefined;
};

const NAMES = {
  Subtype: PDFName.of('Subtype'), Form: PDFName.of('Form'), Image: PDFName.of('Image'), Encoding: PDFName.of('Encoding'), Resources: PDFName.of('Resources'),
  Type3: PDFName.of('Type3'), CharProcs: PDFName.of('CharProcs'),
} as const;
// Streams whose bytes pdf.js runs as content in the page's graphics state
// stack. A form XObject only when it says it is one, as pdf.js decides.
const CONTENT_ROLES: ReadonlySet<SkeletonRole> = new Set(['glyph', 'mask_group', 'pattern']);
// A font's data that moves no graphics state: the descriptor (and with it
// the font programs), the Unicode map and the glyph index map.
const FONT_DATA_KEYS: ReadonlySet<string> = new Set(['FontDescriptor', 'ToUnicode', 'CIDToGIDMap']);
// Width keys of a composite font, dropped from every font in the probe.
const FONT_WIDTH_KEYS: ReadonlySet<string> = new Set(['W', 'W2', 'DW2']);
// Arrays only a Type 3 font keeps in the probe, beside an encoding dict.
const TYPE3_FONT_KEYS: ReadonlySet<string> = new Set(['Widths', 'FontMatrix', 'FontBBox']);
const STREAM_KEYS: ReadonlySet<PDFName> = new Set(['Length', 'Filter', 'DecodeParms', 'DL', 'F', 'FFilter', 'FDecodeParms'].map((key) => PDFName.of(key)));

// A random integer of nine digits, written and read back exactly.
function createNonce(): number {
  const [value = 0] = crypto.getRandomValues(new Uint32Array(1));
  return 100_000_000 + (value % 800_000_000);
}

function encodeText(text: string): Uint8Array {
  return Uint8Array.from(text, (character) => character.charCodeAt(0) & 0xff);
}

// The role of the value under key in a dict of this role, or null when
// the probe leaves it out.
function assignProbeRole(role: SkeletonRole, key: string): SkeletonRole | null {
  const drawn = assignDrawnRole(role, key);
  if (drawn !== null) return drawn;
  if (isClosedRole(role) || (role === 'font' && FONT_DATA_KEYS.has(key))) return null;
  return 'value';
}

function copyRef(copy: Copy, ref: PDFRef, role: SkeletonRole): PDFRef {
  const found = copy.source.lookup(ref);
  if (found instanceof PDFRawStream && isImage(copy, found, role)) return copyImage(copy);
  const key = `${ref.tag}:${role}`;
  const known = copy.refs.get(key);
  if (known !== undefined) return known;
  const to = copy.target.nextRef();
  copy.refs.set(key, to);
  copy.queue.push({ from: ref, to, role });
  return to;
}

// Whether pdf.js may run glyph procedures of this font: its own /Subtype
// says Type 3 (a composite font's descendant is its own font dict here),
// or it has /CharProcs, as the execution graph reads it.
function isType3Font(copy: Copy, dict: PDFDict): boolean {
  return copy.source.lookup(dict.get(NAMES.Subtype)) === NAMES.Type3 || dict.has(NAMES.CharProcs);
}

// Font keys pdf.js reads again for every font dictionary it translates,
// shared or not (verify-30, V30-1): an encoding's /Differences becomes a
// map and a Unicode map, /Widths, /W and /W2 arrays of widths, and
// /FontMatrix, /FontBBox and /DW2 are copied. None moves a graphics
// state or chooses which operators run, but in a Type 3 font the
// encoding chooses the glyph each code shows and the matrix places it.
// So a font other than Type 3 loses all of them, keeping a named
// encoding, and a Type 3 font keeps /Encoding, /Widths, /FontMatrix and
// /FontBBox, which build-execution-graph.ts charges per font. /W, /W2
// and /DW2 are read only for composite fonts, whose glyphs run nothing
// either way.
function isDroppedFontKey(copy: Copy, at: { readonly key: string; readonly value: PDFObject; readonly type3: boolean }): boolean {
  if (FONT_WIDTH_KEYS.has(at.key)) return true;
  if (at.type3) return false;
  if (TYPE3_FONT_KEYS.has(at.key)) return true;
  return at.key === 'Encoding' && copy.source.lookup(at.value) instanceof PDFDict;
}

function copyDict(copy: Copy, dict: PDFDict, role: SkeletonRole): PDFDict {
  const copied = copy.target.obj({});
  const type3 = role === 'font' && isType3Font(copy, dict);
  for (const [key, value] of dict.entries()) {
    const name = key.decodeText();
    const childRole = assignProbeRole(role, name);
    if (childRole === null) continue;
    if (role === 'font' && isDroppedFontKey(copy, { key: name, value, type3 })) continue;
    // A CMap names composite font codes; any codes will do here.
    if (role === 'font' && key === NAMES.Encoding && copy.source.lookup(value) instanceof PDFRawStream) copied.set(key, PDFName.of('Identity-H'));
    else copied.set(key, copyValue(copy, value, childRole));
  }
  return copied;
}

function streamDict(copy: Copy, dict: PDFDict, role: SkeletonRole): PDFDict {
  const copied = copyDict(copy, dict, role);
  for (const key of STREAM_KEYS) copied.delete(key);
  return copied;
}

function decodeContent(copy: Copy, stream: PDFRawStream): Uint8Array {
  let decoded: Uint8Array;
  try {
    decoded = decodeStreamBounded(stream, MAX_PAGE_CONTENT_BYTES);
  } catch {
    return refuseProbe();
  }
  copy.decoded += decoded.length;
  if (copy.decoded > MAX_PROBE_CONTENT_BYTES) refuseProbe();
  return decoded;
}

function endContent(copy: Copy, content: Uint8Array): Uint8Array {
  const ended = new Uint8Array(content.length + copy.ending.length);
  ended.set(content);
  ended.set(copy.ending, content.length);
  return ended;
}

function isContentStream(stream: PDFRawStream, role: SkeletonRole): boolean {
  return CONTENT_ROLES.has(role) || (role === 'xobject' && stream.dict.get(NAMES.Subtype) === NAMES.Form);
}

function isImage(copy: Copy, stream: PDFRawStream, role: SkeletonRole): boolean {
  return role === 'xobject' && copy.source.lookup(stream.dict.get(NAMES.Subtype)) === NAMES.Image;
}

// An image becomes an empty form that ends with the sentinel, one for
// every image (verify-31, V31-1). An image moves no graphics state; its
// soft mask, mask and optional content each add only a balanced save and
// restore or a marked-content pair, so all of it is left out. pdf.js
// reads the probe with maxImageSize 0 (check-stamp-order.ts), so it
// decodes no image data it is given; a Type 3 glyph is built with errors
// not ignored, where an image would throw and empty the glyph (verify-30,
// V30-2: Chrome and LibreOffice draw colour emoji as Type 3 glyphs that
// draw an image), but a form runs, so the glyph is read to its end.
function createImageForm(copy: Copy): PDFRawStream {
  return PDFRawStream.of(copy.target.obj({ Type: 'XObject', Subtype: 'Form', BBox: [0, 0, 1, 1] }), copy.ending);
}

function copyImage(copy: Copy): PDFRef {
  copy.imageForm ??= copy.target.register(createImageForm(copy));
  return copy.imageForm;
}

function copyStream(copy: Copy, stream: PDFRawStream, role: SkeletonRole): PDFRawStream {
  if (isImage(copy, stream, role)) return createImageForm(copy);
  const bytes = isContentStream(stream, role) ? endContent(copy, decodeContent(copy, stream)) : new Uint8Array(0);
  return PDFRawStream.of(streamDict(copy, stream.dict, role), bytes);
}

function copyValue(copy: Copy, value: PDFObject, role: SkeletonRole): PDFObject {
  if (value instanceof PDFRef) return copyRef(copy, value, role);
  if (value instanceof PDFRawStream) return copyStream(copy, value, role);
  if (value instanceof PDFDict) return copyDict(copy, value, role);
  if (value instanceof PDFArray) return copy.target.obj(value.asArray().map((element, index) => copyValue(copy, element, assignElementRole(role, index) ?? 'value')));
  return value;
}

function drainQueue(copy: Copy): void {
  for (let next = copy.queue.pop(); next !== undefined; next = copy.queue.pop()) {
    const found = copy.source.lookup(next.from);
    copy.target.assign(next.to, found === undefined ? copy.target.obj(null) : copyValue(copy, found, next.role));
  }
}

// Bytes a selection adds to a cell page beside the cell: the form's
// content, its Do and the sentinels.
const SELECTION_BYTES = 128;

// Cells in groups whose selections stay under the probe's page cap, so
// that cap is about the caller's content, not how many pages name a cell
// (verify-28, V28-4). A cell past the cap alone gets a page of its own,
// which the charge refuses.
function packCells(cells: readonly GraphNode[]): GraphNode[][] {
  const bytes = measureCellBytes(cells, PROBE_CAPS);
  const packs: GraphNode[][] = [];
  let current: GraphNode[] = [];
  let used = 0;
  cells.forEach((cell, index) => {
    const size = (bytes[index] ?? 0) + SELECTION_BYTES;
    if (current.length > 0 && used + size > PROBE_CAPS.pageBytes) {
      packs.push(current);
      current = [];
      used = 0;
    }
    current.push(cell);
    used += size;
  });
  if (current.length > 0) packs.push(current);
  return packs;
}

// Pages after the caller's whose forms select every tiling cell of the
// graph once, each under resources that name it, so pdf.js builds it
// with the resources it runs with in a viewer, and check-stamp-order.ts
// walks each, whatever colour space selects it (verify-27, V27-1). Each
// page is a node of the graph, whose edges are its cells.
function addCellPages(probe: PDFDocument, copy: Copy, graph: ExecutionGraph): void {
  for (const cells of packCells(graph.cells)) {
    const forms = probe.context.obj({});
    const contents: Uint8Array[] = [];
    const draws = cells.map((cell, index) => {
      const selector = cell.selector ?? refuseProbe();
      const content = endContent(copy, encodeText(`/Pattern cs ${selector.name.toString()} scn 0 0 1 1 re f`));
      contents.push(content);
      const formDict = probe.context.obj({ Type: 'XObject', Subtype: 'Form', BBox: [0, 0, 1, 1] });
      formDict.set(NAMES.Resources, selector.resources);
      const name = `PfpCells${String(index)}`;
      forms.set(PDFName.of(name), probe.context.register(PDFRawStream.of(formDict, content)));
      return `q /${name} Do Q`;
    });
    const pageContent = endContent(copy, encodeText(draws.join('\n')));
    const page = probe.addPage([1, 1]);
    page.node.set(NAMES.Resources, probe.context.obj({ XObject: forms }));
    page.node.set(PDFName.of('Contents'), probe.context.register(PDFRawStream.of(probe.context.obj({}), pageContent)));
    addCellPage(graph, { content: joinContents([pageContent, ...contents]), cells });
  }
}

function joinContents(parts: readonly Uint8Array[]): Uint8Array {
  const joined = new Uint8Array(parts.reduce((sum, part) => sum + part.length, 0));
  let at = 0;
  for (const part of parts) {
    joined.set(part, at);
    at += part.length;
  }
  return joined;
}

function formatPushes(): string {
  return `q ${'q '.repeat(PROBE_PUSHES)}/${PROBE_FORM_NAME} Do ${'Q '.repeat(PROBE_PUSHES + 1)}`;
}

// The probe of every page of document (the skeleton, or a rewrite's
// original), with the caller's objects copied as pdf.js will need them.
export async function buildStampProbe(document: PDFDocument): Promise<StampProbe> {
  const probe = await PDFDocument.create({ updateMetadata: false });
  const sentinel = createNonce();
  const marker = createNonce();
  const copy: Copy = { source: document.context, target: probe.context, refs: new Map(), queue: [], ending: encodeText(`\n${String(sentinel)} w\n`), decoded: 0, imageForm: undefined };
  for (const page of document.getPages()) {
    const { view } = readPageFrame(page);
    const resources = page.node.getInheritableAttribute(NAMES.Resources);
    const formDict = probe.context.obj({ Type: 'XObject', Subtype: 'Form', BBox: [view.x, view.y, view.x + view.width, view.y + view.height], Matrix: [1, 0, 0, 1, 0, 0] });
    formDict.set(NAMES.Resources, resources === undefined ? probe.context.obj({}) : copyValue(copy, resources, 'resources'));
    const content = readDecodedContent(document.context, page);
    copy.decoded += content.length;
    const form = probe.context.register(PDFRawStream.of(formDict, endContent(copy, content)));
    const probePage = probe.addPage([view.width, view.height]);
    probePage.node.set(NAMES.Resources, probe.context.obj({ XObject: { [PROBE_FORM_NAME]: form } }));
    const marked = `q ${PROBE_MARKER_MATRIX.join(' ')} cm ${String(marker)} w Q`;
    probePage.node.set(PDFName.of('Contents'), probe.context.register(probe.context.stream(`${formatPushes()}\n${marked}\n`)));
    probePage.node.set(PDFName.of('MediaBox'), probe.context.obj([view.x, view.y, view.x + view.width, view.y + view.height]));
  }
  drainQueue(copy);
  if (copy.decoded > MAX_PROBE_CONTENT_BYTES) refuseProbe();
  const pageCount = probe.getPageCount();
  const graph = buildExecutionGraph(probe.context, listPageRoots(probe));
  addCellPages(probe, copy, graph);
  return { document: probe, sentinel, marker, pageCount, graph };
}
