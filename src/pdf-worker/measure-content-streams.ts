// Bounds the work pdfjs does on a PDF's content (verify-06, V6-2). The
// inflate guard caps bytes, but pdf.js's work grows with every string it
// shows, every byte it parses and every operator it keeps, and a stream
// run many times is interpreted each time. So the execution graph of the
// document (build-execution-graph.ts, verify-28) is charged: each page
// its content's decoded bytes, string operands, string bytes and
// operators, plus for every Do or gs the form or soft mask group its
// plain name operand names, or, when the operand is not a plain name, the
// costliest in reach (which can only overcharge; verify-29, V29-3), for
// content that may select a pattern every tiling cell in reach, and
// each Type 3 glyph procedure once for the document (pdf.js caches
// fonts), at its costliest context. A page or document over a cap is
// refused before pdf.js runs. Caps and timings: plan 0002, Deviations,
// unit 2b.
//
// Every stream run is charged as often as pdf.js runs it (runs, the
// product of the multiplicities on the way), the graph must have no
// cycle but a stream naming itself, and no path may nest more than
// MAX_NESTING_DEPTH streams or MAX_PATTERN_DEPTH tiling cells (verify-27,
// V27-3).
//
// Since verify-08 the text caps run on the analysis copy
// (build-analysis-copy.ts), the bytes pdfjs reads, not on the caller's
// file; since verify-26 the stamp probe is charged too, with lower caps.
import type { PDFDocument } from 'pdf-lib';
import { buildExecutionGraph, listPageRoots, type ExecutionGraph, type GraphNode } from '@/pdf-worker/build-execution-graph';
import { MAX_PATTERN_DEPTH } from '@/pdf-worker/merge-pattern-resources';

// text: the bytes of the string operands, decoded (verify-09, Follow-up).
// operators: at most how many operators pdf.js reads, which only the
// stamp probe caps (check-stamp-order.ts). runs: streams pdf.js runs.
type Charge = { readonly bytes: number; readonly strings: number; readonly text: number; readonly operators: number; readonly runs: number };

// A dense 30-page contract with every glyph its own string is about 5,600
// strings and 0.25 MB a page, 170,000 strings and 7.5 MB in all. A string
// costs pdfjs and the layout about 3 microseconds; bytes that show no
// text, such as vector drawing, about 35 ms a MB.
// pdfjs and the layout also keep memory per glyph shown, about 26 bytes a
// byte of string: 16 MB of strings on 4 pages peaked 455 to 540 MB above
// baseline. The most string bytes we found in a real file are 7,535 on a
// page and 215,000 in all (matplotlib, 30 pages of 60 lines). Runs are
// capped as strings are: each run also counts as a string.
const PAGE_CAP: Charge = { bytes: 4 * 1024 * 1024, strings: 60_000, text: 256 * 1024, operators: Number.POSITIVE_INFINITY, runs: 60_000 };
const DOCUMENT_CAP: Charge = { bytes: 16 * 1024 * 1024, strings: 300_000, text: 1024 * 1024, operators: Number.POSITIVE_INFINITY, runs: 300_000 };
// Type3 glyph procedures in all, once each, with the forms they draw:
// pdfjs builds an operator list for each glyph of a font it loads, about
// 16 bytes a byte of procedure, so three 3.9 MB procedures peaked 215 to
// 275 MB above baseline. matplotlib's Type3 fonts for 30 pages of text in
// six faces and math total 0.26 MB.
export const MAX_TYPE3_PROCEDURE_BYTES = 2 * 1024 * 1024;
const TYPE3_CAP: Charge = { ...DOCUMENT_CAP, bytes: MAX_TYPE3_PROCEDURE_BYTES };
// Each stream run by Do, gs or a pattern also costs pdfjs a lookup and a
// state save even when empty, so it counts as one string on top of what
// it runs, and as the operators pdf.js adds around it (its begin and
// end, a group's).
const RUN_CHARGE: Charge = { bytes: 0, strings: 1, text: 0, operators: 4, runs: 0 };
// Streams nested in streams on any path. Real files nest forms a few
// deep.
const MAX_NESTING_DEPTH = 64;

export const MAX_PAGE_CONTENT_BYTES = PAGE_CAP.bytes;

const OVER_CAP = Symbol('content-over-cap');

// The page cap's bytes, and the operators of the whole document, for a
// reader that keeps more per byte than text extraction does
// (check-stamp-order.ts). heldOperators caps the operators of the
// largest page together with those of every Type 3 glyph procedure,
// counted twice: such a reader keeps glyph lists for the whole document,
// in two copies, while it reads each page.
export type ContentCaps = { readonly pageBytes: number; readonly operators: number; readonly heldOperators: number };

// height: streams on the longest path from here; cells: tiling cells on
// the path with the most.
type Measured = { readonly charge: Charge; readonly height: number; readonly cells: number };

type Charger = {
  readonly measured: Map<GraphNode, Measured>;
  readonly worst: WeakMap<readonly GraphNode[], Measured>;
  readonly members: WeakMap<readonly GraphNode[], ReadonlySet<GraphNode>>;
  readonly open: Set<GraphNode>;
  readonly pageCap: Charge;
  readonly documentCap: Charge;
  // The stamp probe's: pdf.js builds its images (check-stamp-order.ts).
  readonly refusesImages: boolean;
};

const NOTHING: Measured = { charge: { bytes: 0, strings: 0, text: 0, operators: 0, runs: 0 }, height: 0, cells: 0 };

function overCap(): never {
  // eslint-disable-next-line @typescript-eslint/only-throw-error -- a private sentinel, caught by the callers' callers
  throw OVER_CAP;
}

function addCharge(charge: Charge, more: Charge, cap: Charge): Charge {
  const sum = { bytes: charge.bytes + more.bytes, strings: charge.strings + more.strings, text: charge.text + more.text, operators: charge.operators + more.operators, runs: charge.runs + more.runs };
  if (sum.bytes > cap.bytes || sum.strings > cap.strings || sum.text > cap.text || sum.operators > cap.operators || sum.runs > cap.runs) overCap();
  return sum;
}

function scaleCharge(charge: Charge, times: number): Charge {
  return { bytes: charge.bytes * times, strings: charge.strings * times, text: charge.text * times, operators: charge.operators * times, runs: charge.runs * times };
}

function maxCharge(first: Charge, second: Charge): Charge {
  return {
    bytes: Math.max(first.bytes, second.bytes), strings: Math.max(first.strings, second.strings), text: Math.max(first.text, second.text),
    operators: Math.max(first.operators, second.operators), runs: Math.max(first.runs, second.runs),
  };
}

function maxMeasured(first: Measured, second: Measured): Measured {
  return { charge: maxCharge(first.charge, second.charge), height: Math.max(first.height, second.height), cells: Math.max(first.cells, second.cells) };
}

// The costliest stream of a list, once per list: lists of a resource map
// are shared by every context that names the map (verify-28, V28-3).
// pdf.js does not run a stream inside itself (getOperatorList ignores a
// circular reference), so a list is measured without the node running
// it, and then not kept for others.
function measureWorst(charger: Charger, list: readonly GraphNode[], at: { readonly self: GraphNode; readonly depth: number }): Measured {
  const members = charger.members.get(list) ?? new Set(list);
  charger.members.set(list, members);
  const shared = !members.has(at.self);
  const known = shared ? charger.worst.get(list) : undefined;
  if (known !== undefined) return known;
  let worst = NOTHING;
  for (const node of list) if (node !== at.self) worst = maxMeasured(worst, measureNode(charger, node, at.depth));
  if (shared) charger.worst.set(list, worst);
  return worst;
}

function measureEdges(charger: Charger, node: GraphNode, depth: number): Measured {
  let total = NOTHING;
  for (const group of node.groups) {
    if (group.mode === 'any') {
      const worst = group.lists.reduce((sum, list) => maxMeasured(sum, measureWorst(charger, list, { self: node, depth })), NOTHING);
      const charge = addCharge(total.charge, scaleCharge(addCharge(RUN_CHARGE, worst.charge, charger.pageCap), group.times), charger.pageCap);
      total = { ...maxMeasured(total, worst), charge };
      continue;
    }
    for (const target of group.lists.flat()) {
      if (target === node) continue;
      const measured = measureNode(charger, target, depth);
      const charge = addCharge(total.charge, scaleCharge(addCharge(RUN_CHARGE, measured.charge, charger.pageCap), group.times), charger.pageCap);
      total = { ...maxMeasured(total, measured), charge };
    }
  }
  return total;
}

// What running node once costs, with everything it runs. A stream that
// names itself is not run there, as pdf.js does not; a longer cycle
// (a stream reached again while it is being measured, through another)
// is refused, since what pdf.js cuts then depends on the path, as are
// paths past the nesting caps.
function measureNode(charger: Charger, node: GraphNode, depth: number): Measured {
  const known = charger.measured.get(node);
  if (known !== undefined) return known;
  if (charger.open.has(node) || depth > MAX_NESTING_DEPTH) overCap();
  // An inline image pdf.js may decode at a size nothing here charges
  // (find-decodable-image.ts; verify-31, V31-1). Text extraction never
  // builds an image, so only the probe refuses it.
  if (charger.refusesImages && node.scan.decodesImage) overCap();
  charger.open.add(node);
  const { scan } = node;
  const own: Charge = { bytes: node.content.length, strings: scan.strings, text: scan.text, operators: scan.operators, runs: 1 };
  const edges = measureEdges(charger, node, depth + 1);
  const measured = { charge: addCharge(own, edges.charge, charger.pageCap), height: edges.height + 1, cells: edges.cells + (node.kind === 'cell' ? 1 : 0) };
  if (measured.height > MAX_NESTING_DEPTH || measured.cells > MAX_PATTERN_DEPTH) overCap();
  charger.open.delete(node);
  charger.measured.set(node, measured);
  return measured;
}

function createCharger(caps: ContentCaps | undefined): Charger {
  const pageCap = { ...PAGE_CAP, bytes: Math.min(caps?.pageBytes ?? PAGE_CAP.bytes, PAGE_CAP.bytes), operators: caps?.operators ?? PAGE_CAP.operators };
  return { measured: new Map(), worst: new WeakMap(), members: new WeakMap(), open: new Set(), pageCap, documentCap: { ...DOCUMENT_CAP, operators: pageCap.operators }, refusesImages: caps !== undefined };
}

// Glyph procedures of every Type 3 font in the graph, once each at its
// costliest context, against the document cap and the cap on procedures.
function chargeGlyphs(charger: Charger, graph: ExecutionGraph, total: Charge): { readonly charge: Charge; readonly procedures: Charge } {
  let charge = total;
  let procedures = NOTHING.charge;
  const cap = { ...TYPE3_CAP, operators: charger.documentCap.operators };
  for (const font of graph.fonts.values()) {
    for (const nodes of font.glyphs.values()) {
      const worst = [...nodes].reduce((sum, node) => maxMeasured(sum, measureNode(charger, node, 0)), NOTHING);
      procedures = addCharge(procedures, worst.charge, cap);
      charge = addCharge(charge, worst.charge, charger.documentCap);
    }
  }
  return { charge, procedures };
}

function chargeGraph(graph: ExecutionGraph, caps: ContentCaps | undefined): Charge {
  const charger = createCharger(caps);
  let total = NOTHING.charge;
  let largestPage = 0;
  for (const page of graph.pages) {
    const { charge } = measureNode(charger, page, 0);
    total = addCharge(total, charge, charger.documentCap);
    largestPage = Math.max(largestPage, charge.operators);
  }
  const { charge, procedures } = chargeGlyphs(charger, graph, total);
  if (largestPage + 2 * procedures.operators > (caps?.heldOperators ?? Number.POSITIVE_INFINITY)) overCap();
  return charge;
}

// Refuses (by throwing) a document whose text work passes a cap, any
// stream that cannot be decoded, a graph past its caps (nodes, entries,
// fonts), or a cycle of two or more streams. A stream that names itself
// is charged without that edge, as pdf.js ignores the circular
// reference (verify-29, V29-5).
export function chargeDocument(document: PDFDocument): void {
  chargeGraph(buildExecutionGraph(document.context, listPageRoots(document)), undefined);
}

// What selecting each cell once costs, by the page bytes it adds: the
// probe's cell pages are filled up to the page cap (verify-28, V28-4).
export function measureCellBytes(cells: readonly GraphNode[], caps: ContentCaps): number[] {
  const charger = createCharger(caps);
  return cells.map((cell) => measureNode(charger, cell, 0).charge.bytes);
}

// pdf.js builds a Type 3 font's glyph lists once per document, with the
// font's /Resources or, lacking them, the resources of wherever it is
// first loaded (loadType3Data), and a viewer loads pages in the order a
// reader shows them (verify-27, V27-2). So a font without resources
// whose glyphs name any resource, found in two contexts of the graph
// (a page's, a form's, a soft mask group's, a glyph's, or a tiling
// cell's merged set; verify-28, V28-1), builds differently by reading
// order: no probe order checks them all. The other caches pdf.js
// 6.5.438 keeps for a document (colour spaces, images, functions) hold
// nothing that moves a graphics state, and forms and cells are built
// again in each operator list.
function hasContextBoundFont(graph: ExecutionGraph): boolean {
  for (const font of graph.fonts.values()) {
    if (font.own !== undefined || font.contexts.size < 2) continue;
    if ([...font.glyphs.values()].some((nodes) => [...nodes].some((node) => node.scan.namesResource))) return true;
  }
  return false;
}

// The stamp probe's charge, with caps, and whether it has a Type 3 font
// whose glyphs depend on the page a viewer loads first.
export function chargeStampProbe(graph: ExecutionGraph, caps: ContentCaps): { readonly contextBound: boolean } {
  chargeGraph(graph, caps);
  return { contextBound: hasContextBoundFont(graph) };
}
