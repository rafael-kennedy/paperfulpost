// A page's visible area and turn, read with pdf-lib as pdfjs reads them
// (build-page-layout.ts): the CropBox clipped to the MediaBox, and /Rotate
// clockwise in quarter turns. Stamping (unit 3) draws each original page
// into a new, unrotated page of its displayed size, so everything it adds
// (stamp, white-out, watermark) is placed in displayed space, the space
// signature fields are stored in.
import type { PDFPage } from 'pdf-lib';

// [a b c d e f]: x' = a x + c y + e, y' = b x + d y + f.
export type Matrix = readonly [number, number, number, number, number, number];
export type Point = readonly [number, number];
export type Box = { readonly x: number; readonly y: number; readonly width: number; readonly height: number };

export type PageFrame = {
  // The visible area in user space.
  readonly view: Box;
  readonly rotate: 0 | 90 | 180 | 270;
  // The displayed page size.
  readonly width: number;
  readonly height: number;
  // User space to displayed space.
  readonly matrix: Matrix;
};

export const IDENTITY: Matrix = [1, 0, 0, 1, 0, 0];

// first, then second.
export function multiplyMatrices(first: Matrix, second: Matrix): Matrix {
  const [a1, b1, c1, d1, e1, f1] = first;
  const [a2, b2, c2, d2, e2, f2] = second;
  return [a1 * a2 + b1 * c2, a1 * b2 + b1 * d2, c1 * a2 + d1 * c2, c1 * b2 + d1 * d2, e1 * a2 + f1 * c2 + e2, e1 * b2 + f1 * d2 + f2];
}

export function applyMatrix(matrix: Matrix, point: Point): Point {
  const [a, b, c, d, e, f] = matrix;
  return [a * point[0] + c * point[1] + e, b * point[0] + d * point[1] + f];
}

function normalizeBox(box: Box): Box {
  return { x: Math.min(box.x, box.x + box.width), y: Math.min(box.y, box.y + box.height), width: Math.abs(box.width), height: Math.abs(box.height) };
}

function intersectBoxes(first: Box, second: Box): Box | null {
  const x = Math.max(first.x, second.x);
  const y = Math.max(first.y, second.y);
  const width = Math.min(first.x + first.width, second.x + second.width) - x;
  const height = Math.min(first.y + first.height, second.y + second.height) - y;
  return width > 0 && height > 0 ? { x, y, width, height } : null;
}

// As pdfjs: a turn that is not a multiple of 90 counts as none.
function readRotate(angle: number): PageFrame['rotate'] {
  if (!Number.isFinite(angle) || angle % 90 !== 0) return 0;
  const turned = (((angle / 90) % 4) + 4) % 4;
  return ([0, 90, 180, 270] as const)[turned] ?? 0;
}

function buildDisplayMatrix(view: Box, rotate: PageFrame['rotate']): Matrix {
  const { x, y, width, height } = view;
  switch (rotate) {
    case 0: return [1, 0, 0, 1, -x, -y];
    case 90: return [0, -1, 1, 0, -y, x + width];
    case 180: return [-1, 0, 0, -1, x + width, y + height];
    case 270: return [0, 1, -1, 0, y + height, -x];
  }
}

export function readPageFrame(page: PDFPage): PageFrame {
  const media = normalizeBox(page.getMediaBox());
  const view = intersectBoxes(normalizeBox(page.getCropBox()), media) ?? media;
  const rotate = readRotate(page.getRotation().angle);
  const turned = rotate === 90 || rotate === 270;
  return { view, rotate, width: turned ? view.height : view.width, height: turned ? view.width : view.height, matrix: buildDisplayMatrix(view, rotate) };
}

export function boxesOverlap(first: Box, second: Box): boolean {
  return first.x < second.x + second.width && second.x < first.x + first.width && first.y < second.y + second.height && second.y < first.y + first.height;
}
