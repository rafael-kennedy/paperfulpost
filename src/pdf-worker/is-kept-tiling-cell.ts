// Which tiling pattern cells pdf.js 6.5.438 keeps once built (plan 0002,
// Revision: streaming upload and incremental stamping, Security
// analysis, item 4; verify-29, V29-1). The execution graph
// (build-execution-graph.ts) charges a cell once per operator list that
// selects it, which holds only for a cell pdf.js keeps.
import { PDFArray, PDFName, PDFNumber, PDFRef, type PDFContext, type PDFObject, type PDFRawStream } from 'pdf-lib';

const NAMES = {
  BBox: PDFName.of('BBox'), XStep: PDFName.of('XStep'), YStep: PDFName.of('YStep'), PaintType: PDFName.of('PaintType'), TilingType: PDFName.of('TilingType'),
} as const;

function readNumber(context: PDFContext, value: PDFObject | undefined): number | undefined {
  const found = value === undefined ? undefined : context.lookup(value);
  return found instanceof PDFNumber && Number.isFinite(found.asNumber()) ? found.asNumber() : undefined;
}

// Whether pdf.js 6.5.438 keeps a cell it built for the rest of the
// operator list (getTilingPatternIR, handleColorN): its /BBox four
// numbers enclosing an area, /XStep and /YStep numbers, /PaintType and
// /TilingType integers, and the map naming it by reference (the cache is
// keyed by it). Otherwise pdf.js builds the whole cell again at every scn
// that selects it and then draws nothing for it (verify-29, V29-1: a
// 900 KiB cell without /XStep selected 1,000 times took 175 s), so the
// graph is refused: no real file needs a cell pdf.js never draws.
// A /BBox pdf.js reads as four numbers enclosing an area
// (lookupNormalRect).
function hasArea(context: PDFContext, value: PDFObject | undefined): boolean {
  const box = value === undefined ? undefined : context.lookup(value);
  if (!(box instanceof PDFArray) || box.size() !== 4) return false;
  const [left, bottom, right, top] = box.asArray().map((corner) => readNumber(context, corner));
  if (left === undefined || bottom === undefined || right === undefined || top === undefined) return false;
  return left !== right && bottom !== top;
}

export function isKeptTilingCell(context: PDFContext, at: { readonly cell: PDFRawStream; readonly entry: PDFObject | undefined }): boolean {
  const { dict } = at.cell;
  const steps = [NAMES.XStep, NAMES.YStep].every((key) => readNumber(context, dict.get(key)) !== undefined);
  const types = [NAMES.PaintType, NAMES.TilingType].every((key) => Number.isInteger(readNumber(context, dict.get(key))));
  return hasArea(context, dict.get(NAMES.BBox)) && steps && types && at.entry instanceof PDFRef;
}
