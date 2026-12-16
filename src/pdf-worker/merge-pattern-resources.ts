// The resources pdf.js builds a tiling pattern cell with (plan 0002,
// Revision: streaming upload and incremental stamping, Security analysis,
// item 4; verify-27, V27-1 and V27-3). pdf.js 6.5.438 builds a cell in
// handleTilingType with Dict.merge of the cell's own /Resources over the
// resources of the content that selects it: per top-level key the cell's
// entry wins, and sub-dictionaries are not merged. So a cell's forms,
// fonts and nested cells depend on where it is selected, and the
// execution graph (build-execution-graph.ts) runs each cell with the
// merged dictionary, which every consumer of the graph reads.
//
// Merged dictionaries are made once per distinct set of entries, so a
// cell whose resources add nothing to the context's is built with the
// context itself, and a walk over merged contexts ends.
import type { PDFContext, PDFDict, PDFName, PDFObject } from 'pdf-lib';

// Tiling cells nested in cells, counted from the page's content: past
// this a file is refused before pdf.js runs (verify-27, V27-3: ten levels
// of ten took our walk 233 s). Real files found draw cells one level deep.
export const MAX_PATTERN_DEPTH = 4;

export type ResourceMerger = {
  readonly context: PDFContext;
  readonly ids: WeakMap<object, number>;
  readonly merged: Map<string, PDFDict>;
  nextID: number;
};

export function createResourceMerger(context: PDFContext): ResourceMerger {
  return { context, ids: new WeakMap(), merged: new Map(), nextID: 1 };
}

function readObjectID(merger: ResourceMerger, value: PDFObject): number {
  const known = merger.ids.get(value);
  if (known !== undefined) return known;
  const id = merger.nextID;
  merger.nextID += 1;
  merger.ids.set(value, id);
  return id;
}

// Whether dict holds exactly these entries, each the same object.
function holdsExactly(dict: PDFDict, entries: ReadonlyMap<PDFName, PDFObject>): boolean {
  const own = dict.entries();
  return own.length === entries.size && own.every(([key, value]) => entries.get(key) === value);
}

// own over outer, as pdf.js merges them; either may be missing.
export function mergePatternResources(merger: ResourceMerger, own: PDFDict | undefined, outer: PDFDict | undefined): PDFDict | undefined {
  if (own === undefined || outer === undefined) return own ?? outer;
  const entries = new Map<PDFName, PDFObject>(own.entries());
  for (const [key, value] of outer.entries()) if (!entries.has(key)) entries.set(key, value);
  if (holdsExactly(own, entries)) return own;
  if (holdsExactly(outer, entries)) return outer;
  const key = [...entries].map(([name, value]) => `${name.toString()}=${String(readObjectID(merger, value))}`).sort().join(' ');
  const known = merger.merged.get(key);
  if (known !== undefined) return known;
  const merged = merger.context.obj({});
  for (const [name, value] of entries) merged.set(name, value);
  merger.merged.set(key, merged);
  return merged;
}
