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
// - fonts: every font a stream's resources name, directly or as a
//   graphics state's /Font, whatever its type: pdf.js translates and keeps
//   each one it sets for the whole document (loadFont), about 20 KB of
//   heap each with its program emptied, so their number is capped a page
//   and in all (verify-29, V29-2), and the arrays it reads again for each
//   font dictionary are charged per font (verify-30, V30-1).
// Content with no solidus names no resource (scan-content.ts), so it runs
// the same everywhere: such a node has no resources and no edges, and is
// one node however many contexts reach it.
//
// A Do or gs whose operand is a plain name token right before it is an
// edge to the form or soft mask group of that name, as pdf.js looks it up
// (verify-29, V29-3: LibreOffice gives every page and form one resources
// dict, and counted edges made each transparency group a caller of every
// other, a cycle pdf.js never runs). Every other Do or gs is counted, not
// matched (verify-07, scan-content.ts): it may draw any form or set any
// soft mask group its resources name. A stream that may select a pattern
// builds every cell its resources name. That can only overcharge, and it
// can only select more cells. A stream a resource map lists that is the
// same in every context (resources of its own, or naming none) becomes a
// node when the map is read, whether or not content runs it: its cells
// are selected and its fonts' contexts counted, which can only refuse
// more.
import { PDFArray, PDFDict, PDFName, PDFNumber, PDFRawStream, type PDFContext, type PDFDocument, type PDFObject } from 'pdf-lib';
import { decodeStreamBounded } from '@/pdf-worker/decode-stream-bounded';
import { isKeptTilingCell } from '@/pdf-worker/is-kept-tiling-cell';
import { createResourceMerger, mergePatternResources, type ResourceMerger } from '@/pdf-worker/merge-pattern-resources';
import { decodeNameBytes, LINE_FEED } from '@/pdf-worker/read-content-token';
import { scanContent, type ContentScan } from '@/pdf-worker/scan-content';

export type StreamKind = 'page' | 'form' | 'mask_group' | 'cell' | 'glyph';

// any: each of times runs draws one stream of any list (Do, gs). each:
// every stream of every list runs once per run of the node (tiling cells,
// and the probe's cell pages).
export type EdgeGroup = { readonly mode: 'any' | 'each'; readonly times: number; readonly lists: readonly (readonly GraphNode[])[] };

// selector: for a cell, resources that name it and the name, so the probe
// can select it as pdf.js would build it. fonts: every font its resources
// name, of any type.
export type GraphNode = {
  readonly kind: StreamKind;
  readonly content: Uint8Array;
  readonly scan: ContentScan;
  readonly resources: PDFDict | undefined;
  readonly groups: EdgeGroup[];
  readonly fonts: PDFDict[];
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
// Distinct font dictionaries the graph reaches, of any type, from one
// page and in all (verify-29, V29-2: 10,000 Type 1 fonts on one page,
// 1.1 MB or 190 KB with object streams, held pdf.js past 128 MB of heap).
// The real-shaped files measured reach at most 4 a page and 4 in all;
// a file merged from many sources may carry a few dozen subsets a page.
// 1,000 fonts at about 20 KB each hold about 20 MB.
export const MAX_PAGE_FONTS = 200;
export const MAX_GRAPH_FONTS = 1000;
// Every stream is decoded at most this far: the page content cap.
const MAX_STREAM_BYTES = 4 * 1024 * 1024;

const NAMES = {
  XObject: PDFName.of('XObject'), ExtGState: PDFName.of('ExtGState'), Pattern: PDFName.of('Pattern'), Font: PDFName.of('Font'),
  Subtype: PDFName.of('Subtype'), Form: PDFName.of('Form'), SMask: PDFName.of('SMask'), G: PDFName.of('G'), Resources: PDFName.of('Resources'),
  CharProcs: PDFName.of('CharProcs'), PatternType: PDFName.of('PatternType'), Contents: PDFName.of('Contents'),
  DescendantFonts: PDFName.of('DescendantFonts'), FontDescriptor: PDFName.of('FontDescriptor'), FontBBox: PDFName.of('FontBBox'), Encoding: PDFName.of('Encoding'), Differences: PDFName.of('Differences'),
} as const;
// A font's arrays pdf.js reads per font dictionary, beside /Differences:
// widths, and the matrix and box it reads for Type 3 and composite fonts.
const FONT_ARRAY_KEYS = ['Widths', 'W', 'W2', 'DW2', 'FontMatrix', 'FontBBox'].map((key) => PDFName.of(key));

// A map's streams: fixed, nodes whatever the context (resources of their
// own, or naming none); bound, streams that take the caller's.
type MapStreams = { readonly fixed: GraphNode[]; readonly bound: PDFRawStream[] };
type MapCells = { readonly fixed: GraphNode[]; readonly bound: (readonly [PDFName, PDFRawStream])[] };
type StateMap = { readonly groups: MapStreams; readonly fonts: PDFDict[] };
type Listed = { readonly map: PDFDict; readonly entries: readonly (readonly [PDFName, PDFObject | undefined])[]; readonly byName: ReadonlyMap<string, PDFObject | undefined> };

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
  readonly listed: Map<PDFDict, Listed>;
  readonly allFonts: Set<PDFDict>;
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

function createNode(build: Build, at: Omit<GraphNode, 'groups' | 'fonts'>): GraphNode {
  build.count += 1;
  if (build.count > MAX_GRAPH_NODES) refuseGraph();
  const node: GraphNode = { ...at, groups: [], fonts: [] };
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

const encodeASCII = (text: string): number[] => Array.from(text, (character) => character.charCodeAt(0));

// A resource map's entries, resolved, and by name as pdf.js reads the
// key pdf-lib writes (its encoded form), read once per map.
function readListing(build: Build, resources: PDFDict, category: PDFName): Listed | undefined {
  const map = lookupDict(build.context, resources.get(category));
  if (map === undefined) return undefined;
  const known = build.listed.get(map);
  if (known !== undefined) return known;
  const entries = map.entries().map(([name, value]) => [name, build.context.lookup(value)] as const);
  const byName = new Map(entries.map(([name, value]) => {
    const encoded = encodeASCII(name.asString());
    return [decodeNameBytes(encoded, { start: 1, end: encoded.length }), value] as const;
  }));
  const listed = { map, entries, byName };
  build.listed.set(map, listed);
  return listed;
}

// The listing, counted against the entry cap each time a context reads
// it, so the cap bounds the entries every node's edges hold in all, and
// so every walk of them (verify-29, V29-5: per context and map, not per
// map).
function listEntries(build: Build, resources: PDFDict, category: PDFName): Listed | undefined {
  const listed = readListing(build, resources, category);
  addEdges(build, listed?.entries.length ?? 0);
  return listed;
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
  const forms = listed.entries.flatMap(([, value]) => (isForm(build, value) ? [value] : []));
  const sorted = sortStreams(build, forms, 'form');
  build.forms.set(listed.map, sorted);
  return sorted;
}

// The soft mask group a graphics state runs at gs, if any.
function readMaskGroup(build: Build, state: PDFObject | undefined): PDFRawStream | undefined {
  if (!(state instanceof PDFDict)) return undefined;
  const group = build.context.lookup(lookupDict(build.context, state.get(NAMES.SMask))?.get(NAMES.G));
  return group instanceof PDFRawStream ? group : undefined;
}

// Soft mask groups and fonts (of any type) of a resources dict's
// graphics states.
function readStates(build: Build, resources: PDFDict): StateMap {
  const listed = listEntries(build, resources, NAMES.ExtGState);
  if (listed === undefined) return { groups: { fixed: [], bound: [] }, fonts: [] };
  const known = build.states.get(listed.map);
  if (known !== undefined) return known;
  const groups: PDFRawStream[] = [];
  const fonts: PDFDict[] = [];
  for (const [, state] of listed.entries) {
    if (!(state instanceof PDFDict)) continue;
    const group = readMaskGroup(build, state);
    if (group !== undefined) groups.push(group);
    const stateFont = build.context.lookup(state.get(NAMES.Font));
    const font = stateFont instanceof PDFArray ? lookupDict(build.context, stateFont.get(0)) : undefined;
    if (font !== undefined) fonts.push(font);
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
    if (!isKeptTilingCell(build.context, { cell, entry: listed.map.get(name) })) refuseGraph();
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
  const fonts = listed.entries.flatMap(([, font]) => (font instanceof PDFDict ? [font] : []));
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

function isForm(build: Build, value: PDFObject | undefined): value is PDFRawStream {
  return value instanceof PDFRawStream && build.context.lookup(value.dict.get(NAMES.Subtype)) === NAMES.Form;
}

function readForm(build: Build, value: PDFObject | undefined): PDFRawStream | undefined {
  return isForm(build, value) ? value : undefined;
}

// Each Do or gs matched to a name: an edge to the stream of that name,
// run with its own resources or the caller's, as many times as named.
function addNamedEdges(build: Build, node: GraphNode, at: { readonly kind: 'form' | 'mask_group'; readonly resources: PDFDict }): void {
  const named = at.kind === 'form' ? node.scan.namedDraws : node.scan.namedStates;
  if (named.size === 0) return;
  const listed = readListing(build, at.resources, at.kind === 'form' ? NAMES.XObject : NAMES.ExtGState);
  addEdges(build, named.size);
  for (const [name, times] of named) {
    const value = listed?.byName.get(name);
    const stream = at.kind === 'form' ? readForm(build, value) : readMaskGroup(build, value);
    if (stream === undefined) continue;
    const target = readNode(build, { kind: at.kind, stream, resources: ownResources(build, stream.dict) ?? at.resources });
    node.groups.push({ mode: 'each', times, lists: [[target]] });
  }
}

function readArrayLength(build: Build, value: PDFObject | undefined): number {
  const found = value === undefined ? undefined : build.context.lookup(value);
  return found instanceof PDFArray ? found.size() : 0;
}

// The entries pdf.js reads into structures of its own, or copies, each
// time it translates a font dictionary, shared arrays included: its
// encoding's /Differences (a map, and a Unicode map built from it), its
// widths, its matrix and boxes (Dict.getArray copies an array on each
// read), and the same for the descendant it reads (verify-30, V30-1: one
// /Differences of 20,000 names named by 199 fonts, 88 KB, held pdf.js
// past 128 MB). The stamp probe (build-stamp-probe.ts) keeps these only
// in Type 3 fonts, whose encoding chooses the glyph a code runs, so there
// this counts those; on the analysis copy (chargeDocument) it counts
// every font's, before pdf.js reads the copy for text.
function chargeFontEntries(build: Build, font: PDFDict): void {
  const descendants = build.context.lookup(font.get(NAMES.DescendantFonts));
  const descendant = descendants instanceof PDFArray ? lookupDict(build.context, descendants.get(0)) : lookupDict(build.context, descendants);
  let entries = 0;
  for (const dict of descendant === undefined ? [font] : [font, descendant]) {
    entries += readArrayLength(build, lookupDict(build.context, dict.get(NAMES.Encoding))?.get(NAMES.Differences));
    entries += readArrayLength(build, lookupDict(build.context, dict.get(NAMES.FontDescriptor))?.get(NAMES.FontBBox));
    for (const key of FONT_ARRAY_KEYS) entries += readArrayLength(build, dict.get(key));
  }
  addEdges(build, entries);
}

function addFonts(build: Build, node: GraphNode, at: { readonly resources: PDFDict; readonly states: StateMap }): void {
  const fonts = [...readFonts(build, at.resources), ...at.states.fonts];
  addEdges(build, fonts.length);
  for (const font of fonts) {
    node.fonts.push(font);
    if (!build.allFonts.has(font)) chargeFontEntries(build, font);
    build.allFonts.add(font);
    if (lookupDict(build.context, font.get(NAMES.CharProcs)) !== undefined) addFont(build, font, at.resources);
  }
  if (build.allFonts.size > MAX_GRAPH_FONTS) refuseGraph();
}

// A node's edges, from what its content asks and its resources name.
function expandNode(build: Build, node: GraphNode): void {
  const { resources, scan } = node;
  if (resources === undefined) return;
  if (scan.draws > 0) node.groups.push({ mode: 'any', times: scan.draws, lists: bindStreams(build, readForms(build, resources), { kind: 'form', resources }) });
  addNamedEdges(build, node, { kind: 'form', resources });
  const states = readStates(build, resources);
  if (scan.states > 0) node.groups.push({ mode: 'any', times: scan.states, lists: bindStreams(build, states.groups, { kind: 'mask_group', resources }) });
  addNamedEdges(build, node, { kind: 'mask_group', resources });
  if (scan.selectsPattern) node.groups.push({ mode: 'each', times: 1, lists: bindCells(build, readCells(build, resources), resources) });
  addFonts(build, node, { resources, states });
}

function expandPending(build: Build): void {
  for (let node = build.pending.pop(); node !== undefined; node = build.pending.pop()) expandNode(build, node);
}

function pushUnseen(walk: { readonly seen: Set<GraphNode>; readonly stack: GraphNode[] }, nodes: Iterable<GraphNode>): void {
  for (const node of nodes) {
    if (walk.seen.has(node)) continue;
    walk.seen.add(node);
    walk.stack.push(node);
  }
}

// The distinct fonts one page may set, through everything it may run,
// glyph procedures of its Type 3 fonts included (verify-29, V29-2). Each
// node's edges are counted against the entry cap, which bounds this walk.
function checkPageFonts(build: Build, page: GraphNode): void {
  const walk = { seen: new Set([page]), stack: [page] };
  const fonts = new Set<PDFDict>();
  for (let node = walk.stack.pop(); node !== undefined; node = walk.stack.pop()) {
    for (const font of node.fonts) {
      fonts.add(font);
      for (const glyphs of build.graph.fonts.get(font)?.glyphs.values() ?? []) pushUnseen(walk, glyphs);
    }
    if (fonts.size > MAX_PAGE_FONTS) refuseGraph();
    for (const group of node.groups) pushUnseen(walk, group.lists.flat());
  }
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
    forms: new Map(), states: new Map(), patterns: new Map(), fontMaps: new Map(), listed: new Map(), allFonts: new Set(), pending: [], count: 0, edges: 0, nextID: 0,
  };
  for (const root of roots) {
    const scan = scanContent(root.content);
    if (scan.overlong) refuseGraph();
    build.graph.pages.push(createNode(build, { kind: 'page', content: root.content, scan, resources: scan.namesResource ? root.resources : undefined, selector: null }));
  }
  expandPending(build);
  for (const page of build.graph.pages) checkPageFonts(build, page);
  return build.graph;
}

// A page of our own that selects cells already in the graph, each once
// (the probe's cell pages): its edges are the cells, not what its
// content names.
export function addCellPage(graph: ExecutionGraph, at: { readonly content: Uint8Array; readonly cells: readonly GraphNode[] }): void {
  graph.pages.push({ kind: 'page', content: at.content, scan: scanContent(at.content), resources: undefined, groups: [{ mode: 'each', times: 1, lists: [at.cells] }], fonts: [], selector: null });
}
