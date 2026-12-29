// pnpm simulate:scan: turns a stamped PDF into the
// kind of scan a signer would mail back, for automated runs of the loop.
// In the Playwright browser already in the tooling, each page is rendered
// at 200 dpi with pdfjs-dist, a synthetic scribble is drawn inside each
// signature field, and the page is turned up to 2 degrees, scaled to 97
// to 100%, given grey noise and JPEG compression. pdf-lib then writes the
// pages into a scan PDF of the same page sizes. Seeded, so a run repeats.
//
//   pnpm simulate:scan <stamped.pdf> <scan.pdf> [sr_ID] [seed]
//
// With a request ID, its signature fields are read from the local API
// with the seed's test or live key (tmp/local-seed.json), or first with
// the key in SIMULATE_SCAN_KEY for a request of another account. Fields are drawn at
// their displayed-page coordinates on the stamped page after the cover
// sheet; a page shrunk to 96% for its stamp moves them slightly, which
// is harmless here (a real intake would undo the transform).
import { readFileSync, writeFileSync } from 'node:fs';
import { createServer, type Server } from 'node:http';
import { createRequire } from 'node:module';
import { chromium, type Browser } from '@playwright/test';
import { PDFDocument } from 'pdf-lib';
import { z } from 'zod';

const require = createRequire(import.meta.url);
const DPI = 200;

export type ScanField = { readonly page: number; readonly x: number; readonly y: number; readonly width: number; readonly height: number };

const ASSETS: Readonly<Record<string, string>> = {
  '/pdf.mjs': require.resolve('pdfjs-dist/build/pdf.mjs'),
  '/pdf.worker.mjs': require.resolve('pdfjs-dist/build/pdf.worker.mjs'),
};

// The render page loads pdfjs as a module and leaves it on window.
const RENDER_PAGE = `<!doctype html><title>simulate scan</title><script type="module">
import * as pdfjs from '/pdf.mjs';
pdfjs.GlobalWorkerOptions.workerSrc = '/pdf.worker.mjs';
window.pdfjsLib = pdfjs;
</script>`;

type PDFJS = {
  readonly getDocument: (source: { data: Uint8Array }) => {
    readonly promise: Promise<{
      readonly numPages: number;
      readonly getPage: (n: number) => Promise<{ getViewport: (o: { scale: number }) => { width: number; height: number }; render: (o: unknown) => { promise: Promise<void> } }>;
    }>;
  };
};

// What the render page's script leaves on window: only the part of
// pdfjs used here is named.
declare global {
  interface Window {
    pdfjsLib?: PDFJS;
  }
}

// A local origin for the render page, so pdfjs loads as modules.
async function serveRenderer(): Promise<{ readonly origin: string; readonly server: Server }> {
  const server = createServer((incoming, outgoing) => {
    const path = ASSETS[incoming.url ?? ''];
    if (path === undefined) {
      outgoing.writeHead(200, { 'content-type': 'text/html' });
      outgoing.end(RENDER_PAGE);
      return;
    }
    outgoing.writeHead(200, { 'content-type': 'text/javascript' });
    outgoing.end(readFileSync(path));
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const address = server.address();
  if (address === null || typeof address === 'string') throw new TypeError('simulate-scan: no port');
  return { origin: `http://127.0.0.1:${String(address.port)}`, server };
}

type RenderInput = { readonly pdfBase64: string; readonly fields: readonly ScanField[]; readonly seed: number; readonly dpi: number };
type RenderedPage = { readonly jpegBase64: string; readonly width: number; readonly height: number };

// Runs in the browser page: everything it needs is inside it.
async function renderInBrowser(input: RenderInput): Promise<RenderedPage[]> {
  const pdfjs = window.pdfjsLib;
  if (pdfjs === undefined) throw new TypeError('pdfjs did not load');
  let state = input.seed >>> 0;
  const random = (): number => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  const pdfBytes = Uint8Array.from(atob(input.pdfBase64), (character) => character.charCodeAt(0));
  const loaded = await pdfjs.getDocument({ data: pdfBytes }).promise;
  const scale = input.dpi / 72;
  const pages: RenderedPage[] = [];
  for (let number = 1; number <= loaded.numPages; number += 1) {
    const page = await loaded.getPage(number);
    const viewport = page.getViewport({ scale });
    const drawn = document.createElement('canvas');
    drawn.width = Math.round(viewport.width);
    drawn.height = Math.round(viewport.height);
    const context = drawn.getContext('2d');
    if (context === null) throw new TypeError('no 2d context');
    context.fillStyle = 'white';
    context.fillRect(0, 0, drawn.width, drawn.height);
    await page.render({ canvasContext: context, viewport, canvas: drawn }).promise;
    // The scribble: a seeded run of curves inside each field of the page
    // (stamped page n + 1 is the caller's page n, after the cover sheet).
    context.strokeStyle = '#1b2a6b';
    context.lineWidth = 2.5;
    for (const field of input.fields.filter((entry) => entry.page + 1 === number)) {
      const left = field.x * scale;
      const top = (viewport.height / scale - field.y - field.height) * scale;
      const width = field.width * scale;
      const height = field.height * scale;
      context.beginPath();
      context.moveTo(left + width * 0.05, top + height * (0.4 + random() * 0.3));
      for (let step = 1; step <= 6; step += 1) {
        const x = left + width * (0.05 + step * 0.15);
        context.quadraticCurveTo(x - width * 0.07, top + height * random(), x, top + height * (0.3 + random() * 0.5));
      }
      context.stroke();
    }
    const scan = document.createElement('canvas');
    scan.width = drawn.width;
    scan.height = drawn.height;
    const scanContext = scan.getContext('2d');
    if (scanContext === null) throw new TypeError('no 2d context');
    scanContext.fillStyle = 'white';
    scanContext.fillRect(0, 0, scan.width, scan.height);
    const angle = ((random() * 4 - 2) * Math.PI) / 180;
    const shrink = 0.97 + random() * 0.03;
    scanContext.translate(scan.width / 2, scan.height / 2);
    scanContext.rotate(angle);
    scanContext.scale(shrink, shrink);
    scanContext.drawImage(drawn, -drawn.width / 2, -drawn.height / 2);
    scanContext.setTransform(1, 0, 0, 1, 0, 0);
    const image = scanContext.getImageData(0, 0, scan.width, scan.height);
    for (let index = 0; index < image.data.length; index += 4) {
      const noise = (random() - 0.5) * 24;
      for (let channel = 0; channel < 3; channel += 1) image.data[index + channel] = Math.max(0, Math.min(255, (image.data[index + channel] ?? 0) + noise));
    }
    scanContext.putImageData(image, 0, 0);
    pages.push({ jpegBase64: scan.toDataURL('image/jpeg', 0.8).slice('data:image/jpeg;base64,'.length), width: viewport.width / scale, height: viewport.height / scale });
  }
  return pages;
}

function toBase64(bytes: Uint8Array): string {
  let binary = '';
  for (let index = 0; index < bytes.length; index += 0x8000) binary += String.fromCharCode(...bytes.subarray(index, index + 0x8000));
  return btoa(binary);
}

// The scan PDF for the stamped PDF, drawn in the given browser.
export async function simulateScan(browser: Browser, stamped: Uint8Array, options: { readonly fields: readonly ScanField[]; readonly seed: number }): Promise<Uint8Array> {
  const { origin, server } = await serveRenderer();
  const page = await browser.newPage();
  try {
    await page.goto(origin);
    await page.waitForFunction(() => window.pdfjsLib !== undefined);
    const rendered = await page.evaluate(renderInBrowser, { pdfBase64: toBase64(stamped), fields: options.fields, seed: options.seed, dpi: DPI });
    const output = await PDFDocument.create();
    for (const scanned of rendered) {
      const image = await output.embedJpg(scanned.jpegBase64);
      output.addPage([scanned.width, scanned.height]).drawImage(image, { x: 0, y: 0, width: scanned.width, height: scanned.height });
    }
    return await output.save();
  } finally {
    await page.close();
    server.close();
  }
}

const fieldsAnswerSchema = z.object({ signature_fields: z.array(z.object({ page: z.number(), x: z.number(), y: z.number(), width: z.number(), height: z.number() })) });

async function readFields(requestID: string | undefined): Promise<ScanField[]> {
  if (requestID === undefined) return [];
  const keys = z.object({ testKey: z.string(), liveKey: z.string() }).parse(JSON.parse(readFileSync('tmp/local-seed.json', 'utf8')));
  // A request is found only with a key of its own mode.
  const own = process.env['SIMULATE_SCAN_KEY'];
  for (const key of [...(own === undefined ? [] : [own]), keys.testKey, keys.liveKey]) {
    const response = await fetch(`http://localhost:8787/v1/signature_requests/${requestID}`, { headers: { authorization: `Bearer ${key}` } });
    if (response.ok) return fieldsAnswerSchema.parse(await response.json()).signature_fields;
  }
  throw new TypeError(`simulate-scan: request ${requestID} not found with any key`);
}

async function main(args: readonly string[]): Promise<void> {
  const [input, output, requestID, seed] = args;
  if (input === undefined || output === undefined) {
    console.error('Usage: pnpm simulate:scan <stamped.pdf> <scan.pdf> [sr_ID] [seed]');
    process.exit(1);
  }
  const executablePath = process.env['PLAYWRIGHT_CHROMIUM_PATH'];
  const browser = await chromium.launch(executablePath === undefined ? {} : { executablePath });
  try {
    const scan = await simulateScan(browser, new Uint8Array(readFileSync(input)), { fields: await readFields(requestID), seed: Number(seed ?? '1') });
    writeFileSync(output, scan);
    console.log(`Wrote ${output}.`);
  } finally {
    await browser.close();
  }
}

if (process.argv[1]?.endsWith('simulate-scan.ts') === true) await main(process.argv.slice(2));
