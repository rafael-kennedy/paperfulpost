// A page's text and geometry as the signer sees it (unit 2b). pdfjs gives
// text runs in the page's user space: unrotated, with the MediaBox origin.
// Signature fields are stored in the displayed page's space instead: origin
// at the lower left of the CropBox after the page's /Rotate (clockwise),
// x to the right, y up, in points. That is the space a caller reads off a
// viewer, and the space a scan of the printed page is in. Plan 0001,
// Signature blocks: coordinates honor /Rotate and CropBox.

export type DisplayedRect = { readonly x: number; readonly y: number; readonly width: number; readonly height: number };

// The visible area ([x0, y0, x1, y1] in user space, CropBox clipped to the
// MediaBox) and the display rotation, as pdfjs reports them.
export type PageGeometry = { readonly view: readonly number[]; readonly rotate: number };

export type TextRun = {
  readonly str: string;
  readonly transform: readonly number[];
  readonly width: number;
  readonly height: number;
  readonly hasEOL: boolean;
};

export type PageLayout = {
  // The displayed page size.
  readonly width: number;
  readonly height: number;
  // The page's text runs joined in reading order, with a line break
  // between runs on different baselines.
  readonly text: string;
  // The displayed box of text[start, end), or null when the runs it covers
  // carry no usable position. Logarithmic in the page's runs plus the runs
  // covered, so a page of many runs costs no more per match.
  readonly locate: (start: number, end: number) => DisplayedRect | null;
  // The displayed box of every run with text, for unit 3's choice of a
  // free corner for the stamp.
  readonly textBoxes: readonly DisplayedRect[];
};

// [a b c d e f]: the run's text matrix in user space, font size included.
type Matrix = readonly [number, number, number, number, number, number];
type Placed = TextRun & { readonly start: number; readonly matrix: Matrix };
type Point = readonly [number, number];

function readMatrix(transform: readonly number[]): Matrix {
  const at = (index: number): number => transform[index] ?? 0;
  return [at(0), at(1), at(2), at(3), at(4), at(5)];
}

// Glyph extent around the baseline as a share of the font size: generous,
// so unit 3's white-out of a tag covers descenders and accents.
const DESCENT = 0.25;
const ASCENT = 1;
// Points between baselines, and the sine of the angle between directions,
// within which two runs count as one line.
const SAME_LINE_TOLERANCE = 0.5;
const SAME_DIRECTION_SINE = 0.01;

type Frame = { readonly x0: number; readonly y0: number; readonly width: number; readonly height: number; readonly rotate: 0 | 90 | 180 | 270 };

function readFrame(geometry: PageGeometry): Frame {
  const [x0 = 0, y0 = 0, x1 = 0, y1 = 0] = geometry.view;
  const turned = ((Math.round(geometry.rotate / 90) % 4) + 4) % 4;
  const rotate = ([0, 90, 180, 270] as const)[turned] ?? 0;
  return { x0: Math.min(x0, x1), y0: Math.min(y0, y1), width: Math.abs(x1 - x0), height: Math.abs(y1 - y0), rotate };
}

// User space to displayed space: shift to the CropBox origin, then turn
// clockwise by /Rotate.
function toDisplayed(frame: Frame, point: Point): Point {
  const px = point[0] - frame.x0;
  const py = point[1] - frame.y0;
  switch (frame.rotate) {
    case 0: return [px, py];
    case 90: return [py, frame.width - px];
    case 180: return [frame.width - px, frame.height - py];
    case 270: return [frame.height - py, px];
  }
}

function displayedSize(frame: Frame): { readonly width: number; readonly height: number } {
  return frame.rotate === 90 || frame.rotate === 270 ? { width: frame.height, height: frame.width } : { width: frame.width, height: frame.height };
}

// The four corners of characters [from, to) of a run, in user space. The
// offset along the baseline is the run's width shared out by character
// count: exact for a run that is the tag alone, an estimate inside a
// longer run in a proportional font.
function runCorners(run: Placed, from: number, to: number): Point[] | null {
  const [a, b, c, d, e, f] = run.matrix;
  const along = Math.hypot(a, b);
  const up = Math.hypot(c, d);
  if (along === 0 || up === 0 || run.str.length === 0 || !Number.isFinite(run.width)) return null;
  const start = (run.width * from) / run.str.length;
  const end = (run.width * to) / run.str.length;
  const bottom = -DESCENT * up;
  const top = ASCENT * up;
  const at = (s: number, t: number): Point => [e + (a / along) * s + (c / up) * t, f + (b / along) * s + (d / up) * t];
  return [at(start, bottom), at(end, bottom), at(start, top), at(end, top)];
}

function boundingRect(points: readonly Point[]): DisplayedRect {
  const xs = points.map((point) => point[0]);
  const ys = points.map((point) => point[1]);
  const x = Math.min(...xs);
  const y = Math.min(...ys);
  return { x, y, width: Math.max(...xs) - x, height: Math.max(...ys) - y };
}

function clampRect(rect: DisplayedRect, size: { readonly width: number; readonly height: number }): DisplayedRect | null {
  const x = Math.max(0, rect.x);
  const y = Math.max(0, rect.y);
  const width = Math.min(size.width, rect.x + rect.width) - x;
  const height = Math.min(size.height, rect.y + rect.height) - y;
  return width > 0 && height > 0 ? { x, y, width, height } : null;
}

function isSameLine(previous: Matrix, next: Matrix): boolean {
  const [a, b, c, d, e1, f1] = previous;
  const [a2, b2, , , e2, f2] = next;
  const along = Math.hypot(a, b);
  const up = Math.hypot(c, d);
  if (along === 0 || up === 0) return false;
  // The sine of the angle between the two runs' directions.
  const sameDirection = Math.abs(a * b2 - b * a2) <= SAME_DIRECTION_SINE * along * Math.hypot(a2, b2);
  // Distance between the two baselines, measured across the text.
  const offset = Math.abs(((e2 - e1) * -b + (f2 - f1) * a) / along);
  return sameDirection && offset <= SAME_LINE_TOLERANCE;
}

// Built from parts and a flag rather than by testing the growing string,
// which V8 would flatten on every run (quadratic on a page of many runs).
function placeRuns(runs: readonly TextRun[]): { readonly text: string; readonly placed: readonly Placed[] } {
  const parts: string[] = [];
  const state = { length: 0, endsLine: false };
  let previous: Matrix | undefined;
  const placed: Placed[] = [];
  const append = (part: string): void => {
    parts.push(part);
    state.length += part.length;
    state.endsLine = part.endsWith('\n');
  };
  for (const run of runs) {
    const matrix = readMatrix(run.transform);
    if (previous !== undefined && !state.endsLine && !isSameLine(previous, matrix)) append('\n');
    placed.push({ ...run, start: state.length, matrix });
    if (run.str.length > 0) {
      append(run.str);
      previous = matrix;
    }
    if (run.hasEOL) append('\n');
  }
  return { text: parts.join(''), placed };
}

// The first run that ends after offset. Runs are placed in text order, so
// both start and end grow with the index.
function findFirstRun(placed: readonly Placed[], offset: number): number {
  let low = 0;
  let high = placed.length;
  while (low < high) {
    const middle = Math.floor((low + high) / 2);
    const run = placed[middle];
    if (run !== undefined && run.start + run.str.length <= offset) low = middle + 1;
    else high = middle;
  }
  return low;
}

export function buildPageLayout(geometry: PageGeometry, runs: readonly TextRun[]): PageLayout {
  const frame = readFrame(geometry);
  const size = displayedSize(frame);
  const { text, placed } = placeRuns(runs);
  const locate = (start: number, end: number): DisplayedRect | null => {
    const corners: Point[] = [];
    for (let index = findFirstRun(placed, start); index < placed.length; index += 1) {
      const run = placed[index];
      if (run === undefined || run.start >= end) break;
      const from = Math.max(start, run.start) - run.start;
      const to = Math.min(end, run.start + run.str.length) - run.start;
      if (from >= to) continue;
      const runPoints = runCorners(run, from, to);
      if (runPoints === null) return null;
      corners.push(...runPoints.map((point) => toDisplayed(frame, point)));
    }
    return corners.length === 0 ? null : clampRect(boundingRect(corners), size);
  };
  const textBoxes = placed.flatMap((run) => {
    const points = runCorners(run, 0, run.str.length);
    return points === null ? [] : [boundingRect(points.map((point) => toDisplayed(frame, point)))];
  });
  return { ...size, text, locate, textBoxes };
}
