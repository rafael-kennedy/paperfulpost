// Every tiling pattern cell a viewer could build, with the resources it
// would be selected under (plan 0002, Revision: streaming upload and
// incremental stamping, Security analysis, item 4; verify-27, V27-1).
// Whether pdf.js builds a cell depends on the colour space selected
// before scn, which the probe cannot always reproduce: the skeleton keeps
// no colour spaces, and an emptied function or profile changes how one
// parses. So the probe selects every cell itself (build-stamp-probe.ts),
// on a page of its own, under each set of resources that names it: the
// page's, a form's or a Type 3 font's own, a soft mask group's, and a
// cell's own merged over the context that selects it, as pdf.js merges
// them (merge-pattern-resources.ts). Selecting a cell twice costs pdf.js
// another build; selecting one the caller never draws can only refuse
// more.
import { PDFArray, PDFDict, PDFName, PDFNumber, PDFRawStream, type PDFContext, type PDFObject } from 'pdf-lib';
import { createResourceMerger, mergePatternResources, MAX_PATTERN_DEPTH, type ResourceMerger } from '@/pdf-worker/merge-pattern-resources';

export type CellUse = { readonly resources: PDFDict; readonly names: readonly PDFName[] };

// Sets of resources searched for cells in all, merged ones included.
const MAX_SEARCHED_RESOURCES = 1024;

const NAMES = {
  Pattern: PDFName.of('Pattern'), PatternType: PDFName.of('PatternType'), XObject: PDFName.of('XObject'), Subtype: PDFName.of('Subtype'),
  Form: PDFName.of('Form'), Font: PDFName.of('Font'), CharProcs: PDFName.of('CharProcs'), ExtGState: PDFName.of('ExtGState'),
  SMask: PDFName.of('SMask'), G: PDFName.of('G'), Resources: PDFName.of('Resources'),
} as const;

type Search = {
  readonly context: PDFContext;
  readonly merger: ResourceMerger;
  readonly seen: Set<PDFDict>;
  readonly queue: { readonly resources: PDFDict; readonly depth: number }[];
  readonly uses: CellUse[];
};

const SEARCH_REFUSED = Symbol('cell-search-refused');

function refuseSearch(): never {
  // eslint-disable-next-line @typescript-eslint/only-throw-error -- a private sentinel, caught by listTilingCells
  throw SEARCH_REFUSED;
}

function lookupDict(context: PDFContext, value: PDFObject | undefined): PDFDict | undefined {
  const found = value === undefined ? undefined : context.lookup(value);
  return found instanceof PDFDict ? found : undefined;
}

function readOwnResources(context: PDFContext, dict: PDFDict): PDFDict | undefined {
  return lookupDict(context, dict.get(NAMES.Resources));
}

function listEntries(context: PDFContext, resources: PDFDict, category: PDFName): [PDFName, PDFObject | undefined][] {
  return (lookupDict(context, resources.get(category))?.entries() ?? []).map(([name, value]) => [name, context.lookup(value)]);
}

function enqueue(search: Search, resources: PDFDict | undefined, depth: number): void {
  if (resources === undefined || search.seen.has(resources)) return;
  search.seen.add(resources);
  if (search.seen.size > MAX_SEARCHED_RESOURCES) refuseSearch();
  search.queue.push({ resources, depth });
}

function isTilingCell(context: PDFContext, value: PDFObject | undefined): value is PDFRawStream {
  if (!(value instanceof PDFRawStream)) return false;
  const type = context.lookup(value.dict.get(NAMES.PatternType));
  return type instanceof PDFNumber && type.asNumber() === 1;
}

function searchCells(search: Search, at: { readonly resources: PDFDict; readonly depth: number }): void {
  const cells = listEntries(search.context, at.resources, NAMES.Pattern).filter((entry): entry is [PDFName, PDFRawStream] => isTilingCell(search.context, entry[1]));
  if (cells.length === 0) return;
  if (at.depth >= MAX_PATTERN_DEPTH) refuseSearch();
  search.uses.push({ resources: at.resources, names: cells.map(([name]) => name) });
  for (const [, cell] of cells) enqueue(search, mergePatternResources(search.merger, readOwnResources(search.context, cell.dict), at.resources), at.depth + 1);
}

// The fonts these resources name, directly or as a graphics state's
// /Font, and the soft mask groups their graphics states name.
function listStateContent(context: PDFContext, resources: PDFDict): { readonly fonts: (PDFObject | undefined)[]; readonly groups: PDFRawStream[] } {
  const fonts = listEntries(context, resources, NAMES.Font).map(([, font]) => font);
  const groups: PDFRawStream[] = [];
  for (const [, state] of listEntries(context, resources, NAMES.ExtGState)) {
    if (!(state instanceof PDFDict)) continue;
    const stateFont = context.lookup(state.get(NAMES.Font));
    if (stateFont instanceof PDFArray) fonts.push(context.lookup(stateFont.get(0)));
    const group = context.lookup(lookupDict(context, state.get(NAMES.SMask))?.get(NAMES.G));
    if (group instanceof PDFRawStream) groups.push(group);
  }
  return { fonts, groups };
}

// Forms, Type 3 fonts with resources of their own, and soft mask groups:
// each runs content with its own resources or these.
function searchContent(search: Search, at: { readonly resources: PDFDict; readonly depth: number }): void {
  const { context } = search;
  const forms = listEntries(context, at.resources, NAMES.XObject).flatMap(([, form]) => (form instanceof PDFRawStream && context.lookup(form.dict.get(NAMES.Subtype)) === NAMES.Form ? [form] : []));
  const { fonts, groups } = listStateContent(context, at.resources);
  for (const stream of [...forms, ...groups]) enqueue(search, readOwnResources(context, stream.dict) ?? at.resources, at.depth);
  for (const font of fonts) {
    if (font instanceof PDFDict && lookupDict(context, font.get(NAMES.CharProcs)) !== undefined) enqueue(search, readOwnResources(context, font), at.depth);
  }
}

// The cells in reach of roots (each page's resources), by the resources
// they are selected under; null past MAX_PATTERN_DEPTH or
// MAX_SEARCHED_RESOURCES.
export function listTilingCells(context: PDFContext, roots: readonly PDFDict[]): CellUse[] | null {
  const search: Search = { context, merger: createResourceMerger(context), seen: new Set(), queue: [], uses: [] };
  try {
    for (const root of roots) enqueue(search, root, 0);
    for (let next = search.queue.shift(); next !== undefined; next = search.queue.shift()) {
      searchCells(search, next);
      searchContent(search, next);
    }
  } catch (error) {
    if (error === SEARCH_REFUSED) return null;
    throw error;
  }
  return search.uses;
}
