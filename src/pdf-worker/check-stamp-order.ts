// Whether pdf.js draws our stamp where we draw it (plan 0002, Revision:
// streaming upload and incremental stamping, Security analysis, item 4;
// verify-25). pdf.js reads the probe (build-stamp-probe.ts) and builds
// its operator list, exactly as it would for the stamped page; this walks
// the list the way pdf.js's canvas (CanvasGraphics, pdf.js 6.5.438)
// executes it, tracking the graphics state stack and the transform:
// - save pushes, restore pops and does nothing on an empty stack;
//   transform multiplies; paintFormXObjectBegin saves and applies the
//   form's matrix, paintFormXObjectEnd restores; beginGroup saves and
//   endGroup restores (canvas.js, save, restore, paintFormXObject*,
//   beginGroup, endGroup).
// - The caller's page content (the /PfpPage form) may pop states it did
//   not push: the stamped page pushes that many before the form, all
//   holding the page's own state, so the count returned per page is how
//   far below the form's own save pdf.js went. Past MAX_SURPLUS_RESTORES
//   the page fails.
// - A plain form inside it pops through to the page in the same way, and
//   is counted the same. Inside anything else (a transparency or soft
//   mask group, a Type 3 glyph, which pdf.js runs between its own save
//   and restore, or a tiling pattern cell) a restore may not pop a state
//   saved outside it: there pdf.js's canvas swaps contexts or keeps a
//   context save of its own, so a pop past the edge is not modelled; it
//   fails. The skeleton drops a form's /Group, so on the incremental
//   path every nested form is held to that rule.
// - The operators pdf.js's canvas throws on (beginInlineImage,
//   beginImageData: "Should not call ...") end the render before the
//   stamp; any of them anywhere fails. So do annotations, which the probe
//   has none of.
// - Every form, glyph and pattern cell must end with the probe's sentinel
//   (pdf.js read it to its end), and the marker must come once, outside
//   the caller's form. Under exactly our transform need not be checked:
//   the page's restores bring the transform back to the one our first q
//   saved unless the caller pops past it, which is past
//   MAX_SURPLUS_RESTORES (verify-27, V27-5).
// - Every tiling cell is walked once, from the probe's cell pages, which
//   select each cell of the execution graph once (build-stamp-probe.ts,
//   build-execution-graph.ts; verify-27, V27-1; verify-28, V28-4), and
//   every operator list once however often it is named (V27-3).
// pdf.js's evaluator closes the marked content and saves a stream leaves
// open, after the sentinel, so those closing operators are allowed there.
import { getDocumentProxy, getResolvedPDFJS } from 'unpdf';
import { chargeStampProbe } from '@/pdf-worker/measure-content-streams';
import { multiplyMatrices, IDENTITY, type Matrix } from '@/pdf-worker/page-frame';
import { MAX_SURPLUS_RESTORES } from '@/pdf-worker/pdf-worker-contract';
import type { PDFDocument } from 'pdf-lib';
import { buildStampProbe, PROBE_CAPS, PROBE_PUSHES, type StampProbe } from '@/pdf-worker/build-stamp-probe';

type PDFDocumentProxy = Awaited<ReturnType<typeof getDocumentProxy>>;
type Operators = Awaited<ReturnType<typeof getResolvedPDFJS>>['OPS'];
type OperatorList = { readonly fnArray: readonly number[]; readonly argsArray: readonly unknown[] };

// The probe's scaffold: q, the pushes, and the form's own save.
const WRAPPER_FLOOR = PROBE_PUSHES + 2;

// linear: a frame whose pops pdf.js's canvas handles as plain pops (the
// caller's form, and plain forms inside it), counted against the pushes.
type Frame = { readonly kind: 'form' | 'group'; readonly floor: number; readonly linear: boolean; lastWidth: number | null };

type Walk = {
  readonly ops: Operators;
  readonly probe: Pick<StampProbe, 'sentinel' | 'marker'>;
  readonly lists: OperatorList[];
  // pdf.js names one cached cell list wherever it is selected again:
  // each is walked once.
  readonly queued: WeakSet<OperatorList>;
  walked: number;
  readonly fonts: Set<string>;
  // The skeleton drops a form's /Group, so on the incremental path any
  // nested form may be a transparency group in the signer's file.
  readonly formsMayBeGroups: boolean;
};

type Machine = { readonly frames: Frame[]; readonly saved: Matrix[]; ctm: Matrix; lowest: number; markers: number };

// What pdf.js's canvas throws on ("Should not call ..."), and what the
// probe has none of.
const THROWING_OPERATORS = ['beginInlineImage', 'beginImageData', 'beginAnnotation', 'endAnnotation'] as const;

const STAMP_FAILED = Symbol('stamp-failed');
const STAMP_TOO_COMPLEX = Symbol('stamp-too-complex');

function failStamp(): never {
  // eslint-disable-next-line @typescript-eslint/only-throw-error -- a private sentinel, caught by checkStampOrder
  throw STAMP_FAILED;
}

function readNumbers(value: unknown): number[] | null {
  let numbers: number[];
  if (value instanceof Float32Array) numbers = Array.from(value);
  else if (Array.isArray(value)) numbers = value.map((entry: unknown) => (typeof entry === 'number' ? entry : Number.NaN));
  else return null;
  return numbers.every((entry) => Number.isFinite(entry)) ? numbers : null;
}

function readArgs(args: unknown): readonly unknown[] {
  return Array.isArray(args) ? args : [];
}

function toMatrix(values: readonly number[] | null): Matrix | null {
  if (values?.length !== 6) return null;
  const [a = 0, b = 0, c = 0, d = 0, e = 0, f = 0] = values;
  return [a, b, c, d, e, f];
}

function save(machine: Machine): void {
  machine.saved.push(machine.ctm);
}

// A pop inside a group, a glyph or a pattern cell may not reach past it:
// there pdf.js's canvas keeps context saves of its own or swaps contexts.
// Elsewhere inside the caller's form it is counted.
function restore(machine: Machine): void {
  const edge = machine.frames.findLast((frame) => !frame.linear);
  const popped = machine.saved.pop();
  if (popped === undefined) {
    // At the page's own level pdf.js ignores it.
    if (edge !== undefined) failStamp();
    return;
  }
  machine.ctm = popped;
  const depth = machine.saved.length;
  if (edge !== undefined && depth < edge.floor) failStamp();
  if (machine.frames.length > 0) machine.lowest = Math.min(machine.lowest, depth);
}

function beginFrame(walk: Walk, machine: Machine, at: { readonly kind: Frame['kind']; readonly matrix: Matrix | null }): void {
  save(machine);
  if (at.matrix !== null) machine.ctm = multiplyMatrices(at.matrix, machine.ctm);
  const outermost = machine.frames.length === 0;
  const linear = at.kind === 'form' && (outermost || !walk.formsMayBeGroups);
  machine.frames.push({ kind: at.kind, floor: machine.saved.length, linear, lastWidth: null });
}

function endFrame(walk: Walk, machine: Machine, kind: Frame['kind']): void {
  const frame = machine.frames.pop();
  if (frame?.kind !== kind) failStamp();
  if (kind === 'form' && frame.lastWidth !== walk.probe.sentinel) failStamp();
  restore(machine);
}

function setLineWidth(walk: Walk, machine: Machine, args: readonly unknown[]): void {
  const [width] = args;
  const frame = machine.frames.at(-1);
  if (frame !== undefined) frame.lastWidth = typeof width === 'number' ? width : null;
  if (width !== walk.probe.marker) return;
  if (machine.frames.length !== 0) failStamp();
  machine.markers += 1;
}

function isOperatorList(value: unknown): value is OperatorList {
  return typeof value === 'object' && value !== null && 'fnArray' in value && 'argsArray' in value && Array.isArray(value.fnArray) && Array.isArray(value.argsArray);
}

// pdf.js's canvas sets the current font from setFont and from a
// graphics state's /Font entry (setGState, ["Font", [loadedName, size]]);
// nothing else sets it, so these are every font whose Type 3 glyphs the
// canvas can run (verify-26, V26-2).
function addStateFonts(walk: Walk, entries: unknown): void {
  if (!Array.isArray(entries)) return;
  entries.forEach((entry: unknown) => {
    if (!Array.isArray(entry) || entry[0] !== 'Font') return;
    const font: unknown = entry[1];
    if (Array.isArray(font) && typeof font[0] === 'string') walk.fonts.add(font[0]);
  });
}

// A tiling pattern cell runs on its own canvas: checked on its own.
function queuePattern(walk: Walk, args: readonly unknown[]): void {
  const list = args[2];
  if (args[0] !== 'TilingPattern' || !isOperatorList(list) || walk.queued.has(list)) return;
  walk.queued.add(list);
  walk.lists.push(list);
}

// Operators that are no stack change and no mark of ours leave the last
// line width of the frame: only a closing restore or marked-content end
// may follow the sentinel.
function forgetWidth(walk: Walk, machine: Machine, fn: number): void {
  const { ops } = walk;
  if (fn === ops.restore || fn === ops.endMarkedContent || fn === ops.dependency) return;
  const frame = machine.frames.at(-1);
  if (frame !== undefined) frame.lastWidth = null;
}

function stepFrame(walk: Walk, machine: Machine, at: { readonly fn: number; readonly args: readonly unknown[] }): boolean {
  const { ops } = walk;
  switch (at.fn) {
    case ops.paintFormXObjectBegin: beginFrame(walk, machine, { kind: 'form', matrix: toMatrix(readNumbers(at.args[0])) }); return true;
    case ops.paintFormXObjectEnd: endFrame(walk, machine, 'form'); return true;
    case ops.beginGroup: beginFrame(walk, machine, { kind: 'group', matrix: null }); return true;
    case ops.endGroup: endFrame(walk, machine, 'group'); return true;
    default: return false;
  }
}

function step(walk: Walk, machine: Machine, at: { readonly fn: number; readonly args: readonly unknown[] }): void {
  const { ops } = walk;
  // A frame's end is checked before its parent forgets its own width.
  const ending = at.fn === ops.paintFormXObjectEnd || at.fn === ops.endGroup;
  if (!ending) forgetWidth(walk, machine, at.fn);
  if (stepFrame(walk, machine, at)) {
    if (ending) forgetWidth(walk, machine, at.fn);
    return;
  }
  if (stepState(walk, machine, at)) return;
  stepOther(walk, machine, at);
}

function stepState(walk: Walk, machine: Machine, at: { readonly fn: number; readonly args: readonly unknown[] }): boolean {
  const { ops } = walk;
  switch (at.fn) {
    case ops.save: save(machine); return true;
    case ops.restore: restore(machine); return true;
    case ops.transform: machine.ctm = multiplyMatrices(toMatrix(readNumbers(at.args)) ?? failStamp(), machine.ctm); return true;
    default: return false;
  }
}

function stepOther(walk: Walk, machine: Machine, at: { readonly fn: number; readonly args: readonly unknown[] }): void {
  const { ops } = walk;
  switch (at.fn) {
    case ops.setLineWidth: setLineWidth(walk, machine, at.args); return;
    case ops.setFont: if (typeof at.args[0] === 'string') walk.fonts.add(at.args[0]); return;
    case ops.setGState: addStateFonts(walk, at.args[0]); return;
    case ops.setFillColorN:
    case ops.setStrokeColorN: queuePattern(walk, at.args); return;
    default: if (THROWING_OPERATORS.some((name) => ops[name] === at.fn)) failStamp();
  }
}

// What pdf.js produced is bounded by the charge in front of it; this
// bounds our walk of it too, if a list were named more than its charge
// counts.
const MAX_WALKED_OPERATORS = 2 * 1_500_000;

function runList(walk: Walk, machine: Machine, list: OperatorList): void {
  if (list.fnArray.length !== list.argsArray.length) failStamp();
  walk.walked += list.fnArray.length;
  if (walk.walked > MAX_WALKED_OPERATORS) {
    // eslint-disable-next-line @typescript-eslint/only-throw-error -- a private sentinel, caught by checkStampOrder
    throw STAMP_TOO_COMPLEX;
  }
  list.fnArray.forEach((fn, index) => {
    step(walk, machine, { fn, args: readArgs(list.argsArray[index]) });
  });
}

// A glyph or a pattern cell: inside a frame of its own, which it may not
// pop, and which it must end with the sentinel.
function checkIsolated(walk: Walk, list: OperatorList): void {
  const root: Frame = { kind: 'form', floor: 0, linear: false, lastWidth: null };
  const machine: Machine = { frames: [root], saved: [], ctm: IDENTITY, lowest: 0, markers: 0 };
  runList(walk, machine, list);
  if (machine.frames.length !== 1 || root.lastWidth !== walk.probe.sentinel || machine.markers !== 0) failStamp();
}

// The page: our scaffold around the caller's form. Returns how far below
// the form's own save pdf.js popped.
function checkPage(walk: Walk, list: OperatorList): number {
  const machine: Machine = { frames: [], saved: [], ctm: IDENTITY, lowest: Number.POSITIVE_INFINITY, markers: 0 };
  runList(walk, machine, list);
  if (machine.frames.length !== 0 || machine.markers !== 1 || machine.saved.length !== 0) failStamp();
  const deficit = Math.max(0, WRAPPER_FLOOR - machine.lowest);
  if (deficit > MAX_SURPLUS_RESTORES) failStamp();
  return deficit;
}

// Type 3 glyph procedures of every font the lists set: pdf.js runs each
// glyph's operator list between a save and a restore of its own.
function readGlyphLists(page: Awaited<ReturnType<PDFDocumentProxy['getPage']>>, id: string): OperatorList[] {
  if (!page.commonObjs.has(id)) return [];
  const font: unknown = page.commonObjs.get(id);
  if (typeof font !== 'object' || font === null || !('charProcOperatorList' in font)) return [];
  const glyphs: unknown = font.charProcOperatorList;
  // pdf.js keeps them in a Map by glyph name.
  if (!(glyphs instanceof Map)) return [];
  return [...glyphs.values()].filter((glyph: unknown) => isOperatorList(glyph));
}

async function readOperatorList(page: Awaited<ReturnType<PDFDocumentProxy['getPage']>>): Promise<OperatorList> {
  const list: unknown = await page.getOperatorList();
  return isOperatorList(list) ? list : failStamp();
}

// The page check alone, on a list given: for its test (the marker count).
export function checkPageList(list: OperatorList, at: { readonly ops: Operators; readonly probe: Pick<StampProbe, 'sentinel' | 'marker'> }): StampOrder {
  try {
    return { pushes: [checkPage({ ...at, lists: [], queued: new WeakSet(), walked: 0, fonts: new Set(), formsMayBeGroups: false }, list)] };
  } catch (error) {
    if (error === STAMP_FAILED) return { reason: 'content_unbalanced' };
    throw error;
  }
}

async function walkProbe(walk: Walk, viewer: PDFDocumentProxy, pageCount: number): Promise<number[]> {
  const deficits: number[] = [];
  const checkedFonts = new Set<string>();
  for (let number = 1; number <= viewer.numPages; number += 1) {
    const page = await viewer.getPage(number);
    const list = await readOperatorList(page);
    // The pages after the caller's select every tiling cell, in forms of
    // ours that pop nothing, and end with the sentinel.
    if (number <= pageCount) deficits.push(checkPage(walk, list));
    else checkIsolated(walk, list);
    for (let more = walk.lists.pop(); more !== undefined; more = walk.lists.pop()) checkIsolated(walk, more);
    for (let font = [...walk.fonts].find((id) => !checkedFonts.has(id)); font !== undefined; font = [...walk.fonts].find((id) => !checkedFonts.has(id))) {
      checkedFonts.add(font);
      walk.lists.push(...readGlyphLists(page, font));
      for (let more = walk.lists.pop(); more !== undefined; more = walk.lists.pop()) checkIsolated(walk, more);
    }
    // pdf.js keeps a page's operator list until the page is cleaned up,
    // so without this every page's list stayed in memory (verify-26,
    // V26-3). Type 3 glyph lists stay with the document's fonts.
    page.cleanup();
  }
  return deficits;
}

// What pdf.js may turn into operator lists here is charged before it
// runs, under PROBE_CAPS (build-stamp-probe.ts).
export type StampOrder = { readonly pushes: readonly number[] } | { readonly reason: 'too_complex' | 'content_unbalanced' };

async function readProbe(document: PDFDocument): Promise<StampProbe | { readonly reason: 'too_complex' | 'content_unbalanced' }> {
  try {
    const probe = await buildStampProbe(document);
    const { contextBound } = chargeStampProbe(probe.graph, PROBE_CAPS);
    // No order of pages checks every glyph list a viewer could build
    // (verify-27, V27-2).
    return contextBound ? { reason: 'content_unbalanced' } : probe;
  } catch {
    // A stream past a cap, a graph past its caps, or a stream that cannot
    // be decoded: buildStampProbe and chargeStampProbe refuse with
    // private sentinels only.
    return { reason: 'too_complex' };
  }
}

// maxImageSize 0: pdf.js drops every image before reading its data
// (verify-31, V31-1: at 1, an inline image declared 1 x 1 was decoded at
// the size its JPEG data claims, 490 MB from a 4 KB upload). Image
// XObjects of the probe are empty forms (build-stamp-probe.ts), so a
// Type 3 glyph that draws one still runs to its end (verify-30, V30-2);
// an inline image in a glyph throws there, and the walk then fails. The
// inline images pdf.js would still decode past this limit are refused
// before it runs (find-decodable-image.ts).
async function openProbe(probe: StampProbe): Promise<PDFDocumentProxy | null> {
  const bytes = await probe.document.save({ useObjectStreams: false, addDefaultPage: false, updateFieldAppearances: false });
  try {
    return await getDocumentProxy(bytes, { verbosity: 0, disableFontFace: true, useSystemFonts: false, maxImageSize: 0, stopAtErrors: false });
  } catch {
    return null;
  }
}

// The states each page must push before the caller's form so that pdf.js
// draws the stamp exactly where we draw it, or why no number of pushes
// within MAX_SURPLUS_RESTORES does. document is the skeleton
// (formsMayBeGroups) or a rewrite's original.
export async function checkStampOrder(document: PDFDocument, formsMayBeGroups: boolean): Promise<StampOrder> {
  const probe = await readProbe(document);
  if ('reason' in probe) return probe;
  const viewer = await openProbe(probe);
  if (viewer === null) return { reason: 'content_unbalanced' };
  const { OPS } = await getResolvedPDFJS();
  try {
    const pushes = await walkProbe({ ops: OPS, probe, lists: [], queued: new WeakSet(), walked: 0, fonts: new Set(), formsMayBeGroups }, viewer, probe.pageCount);
    return pushes.length === document.getPageCount() ? { pushes } : { reason: 'content_unbalanced' };
  } catch (error) {
    if (error === STAMP_FAILED) return { reason: 'content_unbalanced' };
    if (error === STAMP_TOO_COMPLEX) return { reason: 'too_complex' };
    throw error;
  } finally {
    await viewer.loadingTask.destroy();
  }
}
