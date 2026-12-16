// Every place pdf.js runs content, as one graph (plan 0002, Revision:
// streaming upload and incremental stamping, Security analysis, item 4;
// verify-28). Rounds 21 to 28 kept finding that separate walks of "where
// content runs" (the cost charge, the cell search, the Type 3 context
// rule, the probe's cell page) disagreed: a soft mask group the charge
// never entered held a font the context rule never saw (V28-1, V28-2).
// So one traversal builds the graph, and every consumer reads it:
// measure-content-streams.ts charges it (with multiplicity and a depth
// cap) and applies the Type 3 context rule to it, and build-stamp-probe.ts
// selects each of its tiling cells on the probe's cell pages. A new kind
// of edge added here reaches all of them.
//
// Nodes are streams pdf.js runs, each with the resources pdf.js 6.5.438
// runs it with:
// - page content, with the page's resources;
// - forms, drawn by Do, with their own /Resources or the caller's
//   (buildFormXObject);
// - soft mask groups, run by gs each time it sets a graphics state whose
//   /SMask names one, with their own /Resources or the caller's
//   (handleSMask; such a state is never cached, so each gs builds again);
// - tiling pattern cells, selected by scn or SCN (whatever colour space
//   named the pattern), with the cell's /Resources merged over the
//   selector's (handleTilingType, merge-pattern-resources.ts), built once
//   per operator list that selects them;
// - Type 3 glyph procedures, run once per document for each font a
//   stream's resources name (directly or as a graphics state's /Font),
//   with the font's /Resources or, lacking them, the resources of the
//   stream that loads it first.
// Content with no solidus names no resource (scan-content.ts), so it runs
// the same everywhere: such a node has no resources and no edges, and is
// one node however many contexts reach it.
//
// Edges are counted, not matched to names (verify-07): each Do may draw
// any form its resources name, each gs set any soft mask group, and a
// stream that may select a pattern builds every cell its resources name.
// That can only overcharge, and it can only select more cells. A stream
// a resource map lists that is the same in every context (resources of
// its own, or naming none) becomes a node when the map is read, whether
// or not content runs it: its cells are selected and its fonts' contexts
// counted, which can only refuse more.
import { PDFArray, PDFDict, PDFName, PDFNumber, PDFRawStream, type PDFContext, type PDFDocument, type PDFObject } from 'pdf-lib';
import { decodeStreamBounded } from '@/pdf-worker/decode-stream-bounded';
import { createResourceMerger, mergePatternResources, type ResourceMerger } from '@/pdf-worker/merge-pattern-resources';
import { LINE_FEED } from '@/pdf-worker/read-content-token';
import { scanContent, type ContentScan } from '@/pdf-worker/scan-content';

export type StreamKind = 'page' | 'form' | 'mask_group' | 'cell' | 'glyph';

// any: each of times runs draws one stream of any list (Do, gs). each:
// every stream of every list runs once per run of the node (tiling cells,
// and the probe's cell pages).
export type EdgeGroup = { readonly mode: 'any' | 'each'; readonly times: number; readonly lists: readonly (readonly GraphNode[])[] };

// selector: for a cell, resources that name it and the name, so the probe
// can select it as pdf.js would build it.
export type GraphNode = {
  readonly kind: StreamKind;
  readonly content: Uint8Array;
  readonly scan: ContentScan;
  readonly resources: PDFDict | undefined;
  readonly groups: EdgeGroup[];
  readonly selector: { readonly resources: PDFDict; readonly name: PDFName } | null;
};

// A font with glyph procedures. contexts: for a font without /Resources,
// every set of resources it was named in by content that names
// resources; glyphs: each procedure's nodes, one per context it runs in.
export type GlyphFont = { readonly own: PDFDict | undefined; readonly contexts: Set<PDFDict>; readonly glyphs: Map<PDFRawStream, Set<GraphNode>> };

export type ExecutionGraph = {
  readonly pages: GraphNode[];
  readonly cells: GraphNode[];
  readonly fonts: Map<PDFDict, GlyphFont>;
};

export const GRAPH_REFUSED = Symbol('graph-refused');

// Nodes in all, and resource map entries and context-bound targets
// listed in all: past either, too_complex before pdf.js runs. A dense
// real 30-page file has a few hundred nodes; matplotlib's Type 3 fonts
// add one a glyph.
const MAX_GRAPH_NODES = 8192;
const MAX_GRAPH_EDGES = 262_144;
// Every stream is decoded at most this far: the page content cap.
const MAX_STREAM_BYTES = 4 * 1024 * 1024;

const NAMES = {
  XObject: PDFName.of('XObject'), ExtGState: PDFName.of('ExtGState'), Pattern: PDFName.of('Pattern'), Font: PDFName.of('Font'),
  Subtype: PDFName.of('Subtype'), Form: PDFName.of('Form'), SMask: PDFName.of('SMask'), G: PDFName.of('G'), Resources: PDFName.of('Resources'),
  CharProcs: PDFName.of('CharProcs'), PatternType: PDFName.of('PatternType'), Contents: PDFName.of('Contents'),
} as const;

// A map's streams: fixed, nodes whatever the context (resources of their
// own, or naming none); bound, streams that take the caller's.
type MapStreams = { readonly fixed: GraphNode[]; readonly bound: PDFRawStream[] };
type MapCells = { readonly fixed: GraphNode[]; readonly bound: (readonly [PDFName, PDFRawStream])[] };
type StateMap = { readonly groups: MapStreams; readonly fonts: PDFDict[] };

type Build = {
  readonly context: PDFContext;
  readonly merger: ResourceMerger;
  readonly graph: ExecutionGraph;
  readonly ids: WeakMap<object, number>;
  readonly nodes: Map<string, GraphNode>;
  readonly decoded: Map<PDFRawStream, { readonly content: Uint8Array; readonly scan: ContentScan }>;
  readonly forms: Map<PDFDict, MapStreams>;
  readonly states: Map<PDFDict, StateMap>;
  readonly patterns: Map<PDFDict, MapCells>;
  readonly fontMaps: Map<PDFDict, PDFDict[]>;
  readonly pending: GraphNode[];
  count: number;
  edges: number;
  nextID: number;
};

function refuseGraph(): never {
  // eslint-disable-next-line @typescript-eslint/only-throw-error -- a private sentinel, caught by the graph's consumers' callers
  throw GRAPH_REFUSED;
}

function addEdges(build: Build, count: number): void {
  build.edges += count;
  if (build.edges > MAX_GRAPH_EDGES) refuseGraph();
}

function lookupDict(context: PDFContext, value: PDFObject | undefined): PDFDict | undefined {
  const found = value === undefined ? undefined : context.lookup(value);
  return found instanceof PDFDict ? found : undefined;
}

function readID(build: Build, value: object): number {
  const known = build.ids.get(value);
  if (known !== undefined) return known;
  build.nextID += 1;
  const id = build.nextID;
  build.ids.set(value, id);
  return id;
}

function readStream(build: Build, stream: PDFRawStream): { readonly content: Uint8Array; readonly scan: ContentScan } {
  const known = build.decoded.get(stream);
  if (known !== undefined) return known;
  const content = decodeStreamBounded(stream, MAX_STREAM_BYTES);
  const read = { content, scan: scanContent(content) };
  if (read.scan.overlong) refuseGraph();
  build.decoded.set(stream, read);
  return read;
}

function createNode(build: Build, at: Omit<GraphNode, 'groups'>): GraphNode {
  build.count += 1;
  if (build.count > MAX_GRAPH_NODES) refuseGraph();
  const node: GraphNode = { ...at, groups: [] };
  build.pending.push(node);
  if (node.kind === 'cell') build.graph.cells.push(node);
  return node;
}

// The node of stream run with resources; one per stream, kind and
// resources, and one per stream and kind for content naming none.
function readNode(build: Build, at: { readonly kind: StreamKind; readonly stream: PDFRawStream; readonly resources: PDFDict | undefined; readonly selector?: GraphNode['selector'] }): GraphNode {
  const { content, scan } = readStream(build, at.stream);
  const resources = scan.namesResource ? at.resources : undefined;
  const key = `${at.kind}:${String(readID(build, at.stream))}:${resources === undefined ? '0' : String(readID(build, resources))}`;
  const known = build.nodes.get(key);
  if (known !== undefined) return known;
  const node = createNode(build, { kind: at.kind, content, scan, resources, selector: at.selector ?? null });
  build.nodes.set(key, node);
  return node;
}

function ownResources(build: Build, dict: PDFDict): PDFDict | undefined {
  return lookupDict(build.context, dict.get(NAMES.Resources));
}

function listEntries(build: Build, resources: PDFDict, category: PDFName): { readonly map: PDFDict; readonly entries: [PDFName, PDFObject | undefined][] } | undefined {
  const map = lookupDict(build.context, resources.get(category));
  if (map === undefined) return undefined;
  const entries = map.entries();
  addEdges(build, entries.length);
  return { map, entries: entries.map(([name, value]) => [name, build.context.lookup(value)]) };
}

function sortStreams(build: Build, streams: readonly PDFRawStream[], kind: StreamKind): MapStreams {
  const fixed: GraphNode[] = [];
  const bound: PDFRawStream[] = [];
  for (const stream of new Set(streams)) {
    const own = ownResources(build, stream.dict);
    if (own !== undefined || !readStream(build, stream).scan.namesResource) fixed.push(readNode(build, { kind, stream, resources: own }));
    else bound.push(stream);
  }
  return { fixed, bound };
}

function readForms(build: Build, resources: PDFDict): MapStreams {
  const listed = listEntries(build, resources, NAMES.XObject);
  if (listed === undefined) return { fixed: [], bound: [] };
  const known = build.forms.get(listed.map);
  if (known !== undefined) return known;
  const forms = listed.entries.flatMap(([, value]) => (value instanceof PDFRawStream && build.context.lookup(value.dict.get(NAMES.Subtype)) === NAMES.Form ? [value] : []));
  const sorted = sortStreams(build, forms, 'form');
  build.forms.set(listed.map, sorted);
  return sorted;
}

// Soft mask groups and fonts of a resources dict's graphics states.
function readStates(build: Build, resources: PDFDict): StateMap {
  const listed = listEntries(build, resources, NAMES.ExtGState);
  if (listed === undefined) return { groups: { fixed: [], bound: [] }, fonts: [] };
  const known = build.states.get(listed.map);
  if (known !== undefined) return known;
  const groups: PDFRawStream[] = [];
  const fonts: PDFDict[] = [];
  for (const [, state] of listed.entries) {
    if (!(state instanceof PDFDict)) continue;
    const group = build.context.lookup(lookupDict(build.context, state.get(NAMES.SMask))?.get(NAMES.G));
    if (group instanceof PDFRawStream) groups.push(group);
    const stateFont = build.context.lookup(state.get(NAMES.Font));
    const font = stateFont instanceof PDFArray ? lookupDict(build.context, stateFont.get(0)) : undefined;
    if (font !== undefined && lookupDict(build.context, font.get(NAMES.CharProcs)) !== undefined) fonts.push(font);
  }
  const read = { groups: sortStreams(build, groups, 'mask_group'), fonts };
  build.states.set(listed.map, read);
  return read;
}

function isTilingCell(value: PDFObject | undefined): value is PDFRawStream {
  if (!(value instanceof PDFRawStream)) return false;
  const type = value.dict.context.lookup(value.dict.get(NAMES.PatternType));
  return type instanceof PDFNumber && type.asNumber() === 1;
}

function readCells(build: Build, resources: PDFDict): MapCells {
  const listed = listEntries(build, resources, NAMES.Pattern);
  if (listed === undefined) return { fixed: [], bound: [] };
  const known = build.patterns.get(listed.map);
  if (known !== undefined) return known;
  const seen = new Set<PDFRawStream>();
  const cells: MapCells = { fixed: [], bound: [] };
  for (const [name, cell] of listed.entries) {
    if (!isTilingCell(cell) || seen.has(cell)) continue;
    seen.add(cell);
    if (readStream(build, cell).scan.namesResource) cells.bound.push([name, cell]);
    else cells.fixed.push(readNode(build, { kind: 'cell', stream: cell, resources: undefined, selector: { resources, name } }));
  }
  build.patterns.set(listed.map, cells);
  return cells;
}

function readFonts(build: Build, resources: PDFDict): PDFDict[] {
  const listed = listEntries(build, resources, NAMES.Font);
  if (listed === undefined) return [];
  const known = build.fontMaps.get(listed.map);
  if (known !== undefined) return known;
  const fonts = listed.entries.flatMap(([, font]) => (font instanceof PDFDict && lookupDict(build.context, font.get(NAMES.CharProcs)) !== undefined ? [font] : []));
  build.fontMaps.set(listed.map, fonts);
  return fonts;
}

// pdf.js loads a font's glyph procedures once per document, with its own
// resources or the first context's; every context is a node, so each
// list a viewer could build is in the graph.
function readGlyphFont(build: Build, font: PDFDict): GlyphFont {
  const known = build.graph.fonts.get(font);
  if (known !== undefined) return known;
  const record: GlyphFont = { own: ownResources(build, font), contexts: new Set(), glyphs: new Map() };
  build.graph.fonts.set(font, record);
  return record;
}

function addFont(build: Build, font: PDFDict, resources: PDFDict): void {
  const fresh = !build.graph.fonts.has(font);
  const record = readGlyphFont(build, font);
  if (!fresh && (record.own !== undefined || record.contexts.has(resources))) return;
  if (record.own === undefined) record.contexts.add(resources);
  addGlyphs(build, { font, record, resources: record.own ?? resources });
}

function addGlyphs(build: Build, at: { readonly font: PDFDict; readonly record: GlyphFont; readonly resources: PDFDict }): void {
  const { font, record, resources } = at;
  const procedures = lookupDict(build.context, font.get(NAMES.CharProcs))?.entries() ?? [];
  addEdges(build, procedures.length);
  for (const [, value] of procedures) {
    const procedure = build.context.lookup(value);
    if (!(procedure instanceof PDFRawStream)) continue;
    const node = readNode(build, { kind: 'glyph', stream: procedure, resources });
    record.glyphs.set(procedure, (record.glyphs.get(procedure) ?? new Set<GraphNode>()).add(node));
  }
}

function bindStreams(build: Build, streams: MapStreams, at: { readonly kind: StreamKind; readonly resources: PDFDict }): (readonly GraphNode[])[] {
  addEdges(build, streams.bound.length);
  return [streams.fixed, streams.bound.map((stream) => readNode(build, { kind: at.kind, stream, resources: at.resources }))];
}

function bindCells(build: Build, cells: MapCells, resources: PDFDict): (readonly GraphNode[])[] {
  addEdges(build, cells.bound.length);
  return [cells.fixed, cells.bound.map(([name, cell]) => readNode(build, {
    kind: 'cell', stream: cell, resources: mergePatternResources(build.merger, ownResources(build, cell.dict), resources), selector: { resources, name },
  }))];
}

// A node's edges, from what its content asks and its resources name.
function expandNode(build: Build, node: GraphNode): void {
  const { resources, scan } = node;
  if (resources === undefined) return;
  if (scan.draws > 0) node.groups.push({ mode: 'any', times: scan.draws, lists: bindStreams(build, readForms(build, resources), { kind: 'form', resources }) });
  const states = readStates(build, resources);
  if (scan.states > 0) node.groups.push({ mode: 'any', times: scan.states, lists: bindStreams(build, states.groups, { kind: 'mask_group', resources }) });
  if (scan.selectsPattern) node.groups.push({ mode: 'each', times: 1, lists: bindCells(build, readCells(build, resources), resources) });
  const fonts = [...readFonts(build, resources), ...states.fonts];
  addEdges(build, fonts.length);
  for (const font of fonts) addFont(build, font, resources);
}

function expandPending(build: Build): void {
  for (let node = build.pending.pop(); node !== undefined; node = build.pending.pop()) expandNode(build, node);
}

export type PageRoot = { readonly content: Uint8Array; readonly resources: PDFDict | undefined };

// pdf.js reads a page's /Contents array as one stream with a line feed
// after each part, so an operand and its operator may sit in two parts.
function joinParts(parts: readonly Uint8Array[]): Uint8Array {
  const length = parts.reduce((sum, part) => sum + part.length + 1, 0);
  if (length > MAX_STREAM_BYTES) refuseGraph();
  const joined = new Uint8Array(length);
  let offset = 0;
  for (const part of parts) {
    joined.set(part, offset);
    offset += part.length + 1;
    joined[offset - 1] = LINE_FEED;
  }
  return joined;
}

// Each page's content and resources, as pdf.js reads them.
export function listPageRoots(document: PDFDocument): PageRoot[] {
  return document.getPages().map((page) => {
    const contents = page.node.get(NAMES.Contents);
    const resolved = contents === undefined ? undefined : document.context.lookup(contents);
    let references: PDFObject[] = contents === undefined ? [] : [contents];
    if (resolved instanceof PDFArray) references = resolved.asArray();
    const streams = references.flatMap((reference) => {
      const stream = document.context.lookup(reference);
      return stream instanceof PDFRawStream ? [stream] : [];
    });
    return { content: joinParts(streams.map((stream) => decodeStreamBounded(stream, MAX_STREAM_BYTES))), resources: page.node.Resources() };
  });
}

// The graph of every stream pdf.js runs for these pages. Throws
// GRAPH_REFUSED past a cap, and STREAM_REFUSED for a stream that cannot
// be decoded.
export function buildExecutionGraph(context: PDFContext, roots: readonly PageRoot[]): ExecutionGraph {
  const build: Build = {
    context, merger: createResourceMerger(context), graph: { pages: [], cells: [], fonts: new Map() }, ids: new WeakMap(), nodes: new Map(), decoded: new Map(),
    forms: new Map(), states: new Map(), patterns: new Map(), fontMaps: new Map(), pending: [], count: 0, edges: 0, nextID: 0,
  };
  for (const root of roots) {
    const scan = scanContent(root.content);
    if (scan.overlong) refuseGraph();
    build.graph.pages.push(createNode(build, { kind: 'page', content: root.content, scan, resources: scan.namesResource ? root.resources : undefined, selector: null }));
  }
  expandPending(build);
  return build.graph;
}

// A page of our own that selects cells already in the graph, each once
// (the probe's cell pages): its edges are the cells, not what its
// content names.
export function addCellPage(graph: ExecutionGraph, at: { readonly content: Uint8Array; readonly cells: readonly GraphNode[] }): void {
  graph.pages.push({ kind: 'page', content: at.content, scan: scanContent(at.content), resources: undefined, groups: [{ mode: 'each', times: 1, lists: [at.cells] }], selector: null });
}
