// The intake's sandboxed renderer, the only browser code that parses a
// scan. It runs in an iframe with
// sandbox="allow-scripts" and a sandbox CSP of its own, so it has an
// opaque origin: no access to the page, its storage or its cookies. The
// page posts it one file at a time; it renders each page with pdfjs-dist
// (no eval exists in pdfjs-dist 6, and the CSP allows none) or decodes a
// photo, finds every QR code with zxing-wasm, and posts back a PNG crop
// of each with the text it read and where it was. The server decodes each
// crop again and trusts only its own reading. pdfjs runs on this thread
// (globalThis.pdfjsWorker), since an opaque origin cannot start a Worker
// from this origin's script. Its build (vite.renderer.config.ts) puts the
// script and the wasm inside the document, since an opaque origin sends no
// Access cookie and could load neither.
import { getDocument } from 'pdfjs-dist';
import * as pdfjsWorker from 'pdfjs-dist/build/pdf.worker.mjs';
import { prepareZXingModule, readBarcodes } from 'zxing-wasm/reader';
import zxingWasmDataURL from 'zxing-wasm/reader/zxing_reader.wasm?url&inline';
import { z } from 'zod';
import {
  MAX_SCAN_PAGES, pageDrawingSchema, RENDERER_MESSAGES, type DrawnMessage, type DrawnPage, type PageDrawing, type Rectangle, type RenderedMessage,
} from '@/intake/intake-shared';

Object.assign(globalThis, { pdfjsWorker });
const zxingWasm = Uint8Array.from(atob(zxingWasmDataURL.slice(zxingWasmDataURL.indexOf(',') + 1)), (character) => character.charCodeAt(0));
prepareZXingModule({ overrides: { wasmBinary: zxingWasm.buffer } });

// 2x CSS pixels, 144 dpi: a stamped QR code's 1.5 mm modules stay
// several pixels wide even on a 97% scan.
const PDF_SCALE = 2;
const MAX_PHOTO_SIDE = 3000;
// The crop keeps a quiet zone around the code.
const CROP_MARGIN = 0.25;

type Found = RenderedMessage['crops'][number];
type Point = { readonly x: number; readonly y: number };

function createCanvas(width: number, height: number): { canvas: HTMLCanvasElement; context: CanvasRenderingContext2D } {
  const canvas = document.createElement('canvas');
  canvas.width = Math.max(1, Math.round(width));
  canvas.height = Math.max(1, Math.round(height));
  const context = canvas.getContext('2d', { willReadFrequently: true });
  if (context === null) throw new TypeError('no 2d context');
  return { canvas, context };
}

async function encodePNG(canvas: HTMLCanvasElement): Promise<string> {
  const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, 'image/png'));
  if (blob === null) throw new TypeError('no PNG');
  const bytes = new Uint8Array(await blob.arrayBuffer());
  let binary = '';
  for (let index = 0; index < bytes.length; index += 0x8000) binary += String.fromCharCode(...bytes.subarray(index, index + 0x8000));
  return btoa(binary);
}

function boundingBox(points: readonly Point[], canvas: HTMLCanvasElement) {
  const xs = points.map((point) => point.x);
  const ys = points.map((point) => point.y);
  const side = Math.max(Math.max(...xs) - Math.min(...xs), Math.max(...ys) - Math.min(...ys));
  const margin = side * CROP_MARGIN;
  const x = Math.max(0, Math.min(...xs) - margin);
  const y = Math.max(0, Math.min(...ys) - margin);
  return { x, y, width: Math.min(canvas.width - x, side + 2 * margin), height: Math.min(canvas.height - y, side + 2 * margin) };
}

// Every QR code on the drawn page, each as a crop.
async function findCrops(canvas: HTMLCanvasElement, context: CanvasRenderingContext2D, page: number): Promise<Found[]> {
  const image = context.getImageData(0, 0, canvas.width, canvas.height);
  const results = await readBarcodes(image, { formats: ['QRCode'], tryHarder: true, maxNumberOfSymbols: 4 });
  const crops: Found[] = [];
  for (const result of results.filter((entry) => entry.isValid)) {
    const { topLeft, topRight, bottomLeft, bottomRight } = result.position;
    const box = boundingBox([topLeft, topRight, bottomLeft, bottomRight], canvas);
    const crop = createCanvas(box.width, box.height);
    crop.context.fillStyle = 'white';
    crop.context.fillRect(0, 0, crop.canvas.width, crop.canvas.height);
    crop.context.drawImage(canvas, box.x, box.y, box.width, box.height, 0, 0, crop.canvas.width, crop.canvas.height);
    crops.push({ page, claimed_text: result.text, png_base64: await encodePNG(crop.canvas), box });
  }
  return crops;
}

async function renderPDF(bytes: ArrayBuffer): Promise<{ pageCount: number; crops: Found[] }> {
  const task = getDocument({ data: new Uint8Array(bytes), useWasm: false, disableFontFace: true, isOffscreenCanvasSupported: false });
  const loaded = await task.promise;
  const crops: Found[] = [];
  const pageCount = Math.min(loaded.numPages, MAX_SCAN_PAGES);
  for (let number = 1; number <= pageCount; number += 1) {
    const page = await loaded.getPage(number);
    const viewport = page.getViewport({ scale: PDF_SCALE });
    const { canvas, context } = createCanvas(viewport.width, viewport.height);
    // The print intent renders without requestAnimationFrame, which a
    // hidden frame never runs.
    await page.render({ canvas, canvasContext: context, viewport, intent: 'print' }).promise;
    crops.push(...(await findCrops(canvas, context, number)));
  }
  await task.destroy();
  return { pageCount, crops };
}

async function renderPhoto(bytes: ArrayBuffer): Promise<{ pageCount: number; crops: Found[] }> {
  const bitmap = await createImageBitmap(new Blob([bytes]), { imageOrientation: 'from-image' });
  const scale = Math.min(1, MAX_PHOTO_SIDE / Math.max(bitmap.width, bitmap.height));
  const { canvas, context } = createCanvas(bitmap.width * scale, bitmap.height * scale);
  context.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
  return { pageCount: 1, crops: await findCrops(canvas, context, 1) };
}

// One page as an image at 108 dpi, with its rectangles moved from page
// points to the image's pixels through the page's own viewport (which
// applies its rotation and crop box).
const DRAW_SCALE = 1.5;

type Viewport = { readonly convertToViewportPoint: (x: number, y: number) => number[] };

function toPixels(viewport: Viewport, rectangle: Rectangle): Rectangle {
  const [x1 = 0, y1 = 0] = viewport.convertToViewportPoint(rectangle.x, rectangle.y);
  const [x2 = 0, y2 = 0] = viewport.convertToViewportPoint(rectangle.x + rectangle.width, rectangle.y + rectangle.height);
  return { x: Math.min(x1, x2), y: Math.min(y1, y2), width: Math.abs(x2 - x1), height: Math.abs(y2 - y1) };
}

async function drawPDF(bytes: ArrayBuffer, drawings: readonly PageDrawing[]): Promise<DrawnPage[]> {
  const task = getDocument({ data: new Uint8Array(bytes), useWasm: false, disableFontFace: true, isOffscreenCanvasSupported: false });
  const loaded = await task.promise;
  const drawn: DrawnPage[] = [];
  for (const drawing of drawings) {
    const page = await loaded.getPage(drawing.number);
    const viewport = page.getViewport({ scale: DRAW_SCALE });
    const { canvas, context } = createCanvas(viewport.width, viewport.height);
    await page.render({ canvas, canvasContext: context, viewport, intent: 'print' }).promise;
    drawn.push({
      number: drawing.number, png_base64: await encodePNG(canvas), width: canvas.width, height: canvas.height,
      rectangles: drawing.rectangles.map((rectangle) => toPixels(viewport, rectangle)),
    });
  }
  await task.destroy();
  return drawn;
}

const drawCallSchema = z.object({
  type: z.literal(RENDERER_MESSAGES.draw), id: z.number().int().min(0), bytes: z.instanceof(ArrayBuffer), pages: z.array(pageDrawingSchema).max(MAX_SCAN_PAGES),
});

async function draw(call: z.infer<typeof drawCallSchema>): Promise<DrawnMessage> {
  try {
    return { type: RENDERER_MESSAGES.drawn, id: call.id, pages: await drawPDF(call.bytes, call.pages), failed: false };
  } catch {
    return { type: RENDERER_MESSAGES.drawn, id: call.id, pages: [], failed: true };
  }
}

const renderCallSchema = z.object({ type: z.literal(RENDERER_MESSAGES.render), index: z.number().int().min(0), kind: z.string(), bytes: z.instanceof(ArrayBuffer) });
type RenderCall = z.infer<typeof renderCallSchema>;

async function render(call: RenderCall): Promise<RenderedMessage> {
  try {
    const rendered = call.kind === 'pdf' ? await renderPDF(call.bytes) : await renderPhoto(call.bytes);
    return { type: RENDERER_MESSAGES.rendered, index: call.index, page_count: rendered.pageCount, crops: rendered.crops, failed: false };
  } catch {
    return { type: RENDERER_MESSAGES.rendered, index: call.index, page_count: 0, crops: [], failed: true };
  }
}

// Answers go only to this document's own URL origin, the page that
// framed it.
window.addEventListener('message', (event) => {
  if (event.source !== window.parent) return;
  const parsed = z.discriminatedUnion('type', [renderCallSchema, drawCallSchema]).safeParse(event.data);
  if (!parsed.success) return;
  const call = parsed.data;
  void (call.type === RENDERER_MESSAGES.render ? render(call) : draw(call)).then((answer) => {
    window.parent.postMessage(answer, location.origin);
  });
});
window.parent.postMessage({ type: RENDERER_MESSAGES.ready }, location.origin);
