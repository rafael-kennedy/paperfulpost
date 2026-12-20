// Which of a page's stamp corners hold drawing (unit 3; plan 0001, The
// stamped document): paths that are stroked or filled, images, inline
// images and shadings, followed into forms. Text is measured from pdfjs's
// text runs instead (build-page-layout.ts), so text operators are skipped
// here.
//
// It reads only the analysis copy (build-analysis-copy.ts), whose content
// streams we re-serialized and charged and which pdfjs's text extraction
// already read, so it adds no stream kind the caps did not count
// (Deviations, unit 3: not pdfjs's operator list, which stops a page at
// the first resource the copy dropped, such as a shading). In the copy an
// image is a stub and an inline image a filled unit square, both drawn
// where the original draws them. Clipping is ignored, so this can only
// find more drawing than there is, which moves the stamp to another
// corner or shrinks the page, never covers content. Work is bounded by
// the copy's own caps; past MAX_OPERATIONS a page counts as full.
import { PDFArray, PDFDict, PDFDocument, PDFName, PDFNumber, PDFRawStream, type PDFContext, type PDFObject } from 'pdf-lib';
import type { AnalysisCopy } from '@/pdf-worker/build-analysis-copy';
import { applyMatrix, multiplyMatrices, readPageFrame, boxesOverlap, type Box, type Matrix, type PageFrame, type Point } from '@/pdf-worker/page-frame';
import { readContentToken, skipWhitespace } from '@/pdf-worker/read-content-token';
import { listStampRegions } from '@/pdf-worker/stamp-corner';

// Operators interpreted in one document; the copy's content cap (16 MB)
// is at most a few million.
const MAX_OPERATIONS = 4_000_000;
// Forms inside forms.
const MAX_FORM_DEPTH = 12;
const UNIT_SQUARE: readonly Point[] = [[0, 0], [1, 0], [0, 1], [1, 1]];
const PAINT_OPERATORS: ReadonlySet<string> = new Set(['S', 's', 'f', 'F', 'f*', 'B', 'B*', 'b', 'b*']);
const NAMES = { XObject: PDFName.of('XObject'), Subtype: PDFName.of('Subtype'), Form: PDFName.of('Form'), Matrix: PDFName.of('Matrix'), Resources: PDFName.of('Resources') } as const;

type GraphicsState = { ctm: Matrix; lineWidth: number };

type Walk = {
  readonly context: PDFContext;
  readonly regions: readonly Box[];
  readonly taken: boolean[];
  readonly open: Set<PDFRawStream>;
  operations: number;
};

const FULL = Symbol('page-full');

function markPoints(walk: Walk, points: readonly Point[], pad: number): void {
  if (points.length === 0) return;
  const xs = points.map((point) => point[0]);
  const ys = points.map((point) => point[1]);
  const box = { x: Math.min(...xs) - pad, y: Math.min(...ys) - pad, width: Math.max(...xs) - Math.min(...xs) + 2 * pad, height: Math.max(...ys) - Math.min(...ys) + 2 * pad };
  walk.regions.forEach((region, index) => {
    if (boxesOverlap(region, box)) walk.taken[index] = true;
  });
}

function lookupDict(context: PDFContext, value: PDFObject | undefined): PDFDict | undefined {
  const found = value === undefined ? undefined : context.lookup(value);
  return found instanceof PDFDict ? found : undefined;
}

function readMatrix(context: PDFContext, value: PDFObject | undefined): Matrix {
  const array = value === undefined ? undefined : context.lookup(value);
  if (!(array instanceof PDFArray) || array.size() !== 6) return [1, 0, 0, 1, 0, 0];
  const numbers = array.asArray().map((entry) => (entry instanceof PDFNumber ? entry.asNumber() : 0));
  return toMatrix(numbers);
}

// The scale a line width is drawn at, roughly: enough to pad a stroke.
function scaleOf(matrix: Matrix): number {
  return Math.max(Math.hypot(matrix[0], matrix[1]), Math.hypot(matrix[2], matrix[3]));
}

type Operands = { numbers: number[]; name: string | null };

function readOperandText(content: Uint8Array, start: number, end: number): string {
  return String.fromCharCode(...content.subarray(start, Math.min(end, start + 64)));
}

function drawXObject(walk: Walk, draw: { readonly state: GraphicsState; readonly resources: PDFDict | undefined; readonly name: string; readonly depth: number }): void {
  const xobjects = lookupDict(walk.context, draw.resources?.get(NAMES.XObject));
  const stream = walk.context.lookup(xobjects?.get(PDFName.of(draw.name)));
  if (!(stream instanceof PDFRawStream)) return;
  if (walk.context.lookup(stream.dict.get(NAMES.Subtype)) !== NAMES.Form) {
    markPoints(walk, UNIT_SQUARE.map((point) => applyMatrix(draw.state.ctm, point)), 0);
    return;
  }
  if (walk.open.has(stream) || draw.depth >= MAX_FORM_DEPTH) return;
  walk.open.add(stream);
  const ctm = multiplyMatrices(readMatrix(walk.context, stream.dict.get(NAMES.Matrix)), draw.state.ctm);
  const resources = lookupDict(walk.context, stream.dict.get(NAMES.Resources)) ?? draw.resources;
  walkContent(walk, { content: stream.getContents(), resources, ctm, depth: draw.depth + 1 });
  walk.open.delete(stream);
}

type Path = { points: Point[] };

type Step = { readonly operands: Operands; readonly path: Path; readonly stack: GraphicsState[]; readonly state: GraphicsState; readonly resources: PDFDict | undefined; readonly depth: number };

// Path construction: the operand offsets of each point an operator adds.
const PATH_POINTS: Readonly<Record<string, readonly number[]>> = { m: [0], l: [0], v: [0, 2], y: [0, 2], c: [0, 2, 4] };

// A cm operand list as a matrix; missing operands read as the identity's.
function toMatrix(numbers: readonly number[]): Matrix {
  const [a = 1, b = 0, c = 0, d = 1, e = 0, f = 0] = numbers;
  return [a, b, c, d, e, f];
}

// The graphics state operators the walk follows: save, restore, the
// transform and the line width (which widens a stroke's footprint).
function applyStateOperator(operator: string, step: Step): GraphicsState | null {
  switch (operator) {
    case 'q':
      step.stack.push(step.state);
      return { ...step.state };
    case 'Q':
      return step.stack.pop() ?? step.state;
    case 'cm':
      return { ...step.state, ctm: multiplyMatrices(toMatrix(step.operands.numbers), step.state.ctm) };
    case 'w':
      return { ...step.state, lineWidth: step.operands.numbers[0] ?? 1 };
    default:
      return null;
  }
}

function addRectangle(step: Step): void {
  const [x = 0, y = 0, width = 0, height = 0] = step.operands.numbers;
  const corners: Point[] = [[x, y], [x + width, y], [x, y + height], [x + width, y + height]];
  step.path.points.push(...corners.map((corner) => applyMatrix(step.state.ctm, corner)));
}

// One operator with its operands; throws FULL when the page counts as
// drawn everywhere.
function applyOperator(walk: Walk, operator: string, step: Step): GraphicsState {
  const changed = applyStateOperator(operator, step);
  if (changed !== null) return changed;
  const { operands, path, state } = step;
  const offsets = PATH_POINTS[operator];
  if (offsets !== undefined) {
    path.points.push(...offsets.map((offset) => applyMatrix(state.ctm, [operands.numbers[offset] ?? 0, operands.numbers[offset + 1] ?? 0])));
  } else if (operator === 're') {
    addRectangle(step);
  } else if (operator === 'n') {
    path.points = [];
  } else if (operator === 'sh') {
    // eslint-disable-next-line @typescript-eslint/only-throw-error -- a private sentinel, caught by findDrawnCorners
    throw FULL;
  } else if (operator === 'Do') {
    if (operands.name !== null) drawXObject(walk, { state, resources: step.resources, name: operands.name, depth: step.depth });
  } else if (PAINT_OPERATORS.has(operator)) {
    markPoints(walk, path.points, (Math.max(state.lineWidth, 1) * scaleOf(state.ctm)) / 2);
    path.points = [];
  }
  return state;
}

function walkContent(walk: Walk, input: { readonly content: Uint8Array; readonly resources: PDFDict | undefined; readonly ctm: Matrix; readonly depth: number }): void {
  const { content } = input;
  const stack: GraphicsState[] = [];
  let state: GraphicsState = { ctm: input.ctm, lineWidth: 1 };
  const path: Path = { points: [] };
  let operands: Operands = { numbers: [], name: null };
  for (let index = skipWhitespace(content, 0); index < content.length;) {
    const token = readContentToken(content, index);
    index = skipWhitespace(content, token.end);
    if (token.kind === 'name') {
      operands.name = readOperandText(content, token.start + 1, token.end);
      continue;
    }
    if (token.kind !== 'regular') continue;
    const text = readOperandText(content, token.start, token.end);
    const number = Number(text);
    if (text !== '' && Number.isFinite(number)) {
      operands.numbers.push(number);
      continue;
    }
    walk.operations += 1;
    // eslint-disable-next-line @typescript-eslint/only-throw-error -- a private sentinel, caught by findDrawnCorners
    if (walk.operations > MAX_OPERATIONS) throw FULL;
    state = applyOperator(walk, text, { operands, path, stack, state, resources: input.resources, depth: input.depth });
    operands = { numbers: [], name: null };
  }
}

export type DrawnCorners = { readonly frame: PageFrame; readonly taken: readonly boolean[] };

// For each page of the copy, which of its stamp regions (displayed space)
// are drawn on.
export async function findDrawnCorners(copy: AnalysisCopy): Promise<DrawnCorners[]> {
  const document = await PDFDocument.load(copy.bytes, { updateMetadata: false });
  const walkState = { operations: 0 };
  return document.getPages().map((page) => {
    const frame = readPageFrame(page);
    const regions = listStampRegions(frame);
    const walk: Walk = { context: document.context, regions, taken: regions.map(() => false), open: new Set(), operations: walkState.operations };
    try {
      const contents = page.node.Contents();
      const stream = contents === undefined ? undefined : document.context.lookup(contents);
      const resources = lookupDict(document.context, page.node.get(NAMES.Resources));
      if (stream instanceof PDFRawStream) walkContent(walk, { content: stream.getContents(), resources, ctm: frame.matrix, depth: 0 });
    } catch (error) {
      if (error !== FULL) throw error;
      walk.taken.fill(true);
    }
    walkState.operations = walk.operations;
    return { frame, taken: walk.taken };
  });
}
