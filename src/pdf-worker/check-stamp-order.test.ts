// Plan 0002, Revision: streaming upload and incremental stamping, Security
// analysis, item 4 (verify-26). What pdf.js's reading of the stamp probe
// costs at upload, and the probe's rules that no stamped file can show:
// the marker, the caps in front of pdf.js and what the probe leaves out.
import { spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import { deflate } from 'pako';
import { PDFDocument } from 'pdf-lib';
import { buildStampProbe } from '@/pdf-worker/build-stamp-probe';
import { checkStampOrder } from '@/pdf-worker/check-stamp-order';
import { createPDFApp } from '@/pdf-worker/create-pdf-app';
import { createPDFWorkerClient } from '@/pdf-worker/pdf-worker-contract';
import { makeRawPDF } from '@/test-utils/make-font-pdf';

const pdfApp = createPDFApp();
const client = createPDFWorkerClient(async (request) => pdfApp.fetch(request));
const encodeLatin1 = (text: string): Uint8Array => Uint8Array.from(text, (character) => character.charCodeAt(0) & 0xff);

type RawObject = Parameters<typeof makeRawPDF>[0][number];

async function verdictOf(bytes: Uint8Array): Promise<string> {
  let at = 0;
  const body = new ReadableStream<Uint8Array>({
    pull: (controller) => {
      if (at >= bytes.length) controller.close();
      else controller.enqueue(bytes.slice(at, (at += 64 * 1024)));
    },
  });
  const answer = await client.surveyPDF(body, 'file');
  return answer.verdict === 'rewrite' ? answer.reason : answer.verdict;
}

// Pages of the content given, objects after them from number 4 + 2 * pages.
function pagesPDF(contents: readonly { readonly dictionary: string; readonly data: Uint8Array }[], resources = '<< >>', extra: readonly RawObject[] = []): Uint8Array {
  const kids = contents.map((_, index) => `${String(4 + 2 * index)} 0 R`).join(' ');
  return makeRawPDF(['<< /Type /Catalog /Pages 2 0 R >>', `<< /Type /Pages /Kids [${kids}] /Count ${String(contents.length)} >>`, resources,
    ...contents.flatMap((content, index) => [`<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources 3 0 R /Contents ${String(5 + 2 * index)} 0 R >>`, content]), ...extra]);
}

const PATH_LINE = '1 2 m 3 4 l S\n';
const paths = (bytes: number) => deflate(PATH_LINE.repeat(Math.floor(bytes / PATH_LINE.length)));

// Type 4 mesh data: free-form triangles of 8-bit flags, coordinates and
// gray, pdf.js parsed all of it at sh.
function meshData(bytes: number): Uint8Array {
  const raw = new Uint8Array(bytes);
  for (let at = 0; at < bytes; at += 1) raw[at] = at % 4 === 0 ? 0 : (at * 37) & 0xff;
  return deflate(raw);
}

const REPOSITORY = path.resolve(import.meta.dirname, '../..');
// Surveys each file named, through the pdf Worker's app, and prints its
// verdict and CPU time, then the process's peak resident size.
const SURVEY_FILES = `
import { readFileSync } from 'node:fs';
import { createPDFApp } from '@/pdf-worker/create-pdf-app';
import { createPDFWorkerClient } from '@/pdf-worker/pdf-worker-contract';
const app = createPDFApp();
const client = createPDFWorkerClient(async (request) => app.fetch(request));
for (const file of process.argv.slice(1)) {
  const started = process.cpuUsage();
  const answer = await client.surveyPDF(new Blob([readFileSync(file)]).stream(), 'file');
  const used = process.cpuUsage(started);
  console.log(JSON.stringify({ verdict: answer.verdict === 'rewrite' ? answer.reason : answer.verdict, seconds: (used.user + used.system) / 1e6 }));
}
console.log(JSON.stringify({ peakMB: process.resourceUsage().maxRSS / 1024 }));
`;

type ChildLine = { readonly verdict?: string; readonly seconds?: number; readonly peakMB?: number };

function readChildLine(line: string): ChildLine {
  const parsed: unknown = JSON.parse(line);
  return typeof parsed === 'object' && parsed !== null ? parsed : {};
}

function readCPUSeconds(since: NodeJS.CpuUsage): number {
  const used = process.cpuUsage(since);
  return (used.user + used.system) / 1e6;
}

describe('the stamp probe', () => {
  // verify-26, V26-3: uploads of kilobytes took pdf.js past a gigabyte:
  // every page's operator list kept, tiling cells and mesh shadings
  // uncharged. The survey runs in a Node process held to the pdf Worker's
  // 128 MB of heap, as workerd holds it (old space: operator lists), and
  // its peak resident size bounds what it holds outside the heap (mesh
  // data).
  it('surveys 6 and 16 pages of path operators, a 3.9 MiB pattern cell, a 32 MiB mesh shading and Type 3 glyphs within 128 MB of heap and in bounded time', () => {
    const pathPages = (count: number) => pagesPDF(Array.from({ length: count }, () => ({ dictionary: '/Filter /FlateDecode', data: paths(1000 * 1024) })));
    const cell = pagesPDF([{ dictionary: '', data: encodeLatin1('/Pattern cs /P1 scn 0 0 612 792 re f') }], '<< /Pattern << /P1 6 0 R >> >>', [
      { dictionary: '/Type /Pattern /PatternType 1 /PaintType 1 /TilingType 1 /BBox [0 0 10 10] /XStep 10 /YStep 10 /Resources << >> /Filter /FlateDecode', data: paths(3.9 * 1024 * 1024) }]);
    const mesh = pagesPDF([{ dictionary: '', data: encodeLatin1('/Sh1 sh') }], '<< /Shading << /Sh1 6 0 R >> >>', [{
      dictionary: '/ShadingType 4 /ColorSpace /DeviceGray /BitsPerCoordinate 8 /BitsPerComponent 8 /BitsPerFlag 8 /Decode [0 612 0 792 0 1] /Filter /FlateDecode',
      data: meshData(32 * 1024 * 1024),
    }]);
    // Type 3 glyph procedures of path operators, which pdf.js keeps for
    // the document, beside a page of them.
    const glyphs = (glyphKiB: number, pageKiB: number) => pagesPDF([{ dictionary: '/Filter /FlateDecode', data: deflate(`BT /T3 12 Tf (abcd) Tj ET\n${PATH_LINE.repeat(Math.floor(pageKiB * 1024 / PATH_LINE.length))}`) }],
      '<< /Font << /T3 6 0 R >> >>', [
        '<< /Type /Font /Subtype /Type3 /FontBBox [0 0 1 1] /FontMatrix [0.001 0 0 0.001 0 0] /Resources << >> /CharProcs << /a 7 0 R /b 8 0 R /c 9 0 R /d 10 0 R >> '
        + '/Encoding << /Type /Encoding /Differences [97 /a /b /c /d] >> /FirstChar 97 /LastChar 100 /Widths [1 1 1 1] >>',
        ...Array.from({ length: 4 }, () => ({ dictionary: '/Filter /FlateDecode', data: deflate(`0 0 d0 ${PATH_LINE.repeat(Math.floor(glyphKiB * 256 / PATH_LINE.length))}`) })),
      ]);
    // Six pages are within the operator budget, so pdf.js reads each.
    const probes = [cell, pathPages(6), pathPages(16), mesh, glyphs(900, 280), glyphs(1500, 10)];
    expect(Math.max(...probes.map((bytes) => bytes.length))).toBeLessThan(160 * 1024);
    const folder = mkdtempSync(path.join(tmpdir(), 'pfp-probe-cost-'));
    try {
      const files = probes.map((bytes, index) => {
        const file = path.join(folder, `${String(index)}.pdf`);
        writeFileSync(file, bytes);
        return file;
      });
      const run = spawnSync(process.execPath, [
        '--max-old-space-size=128', '--experimental-strip-types', '--no-warnings', '--import', './scripts/register-alias.mjs', '--input-type=module', '-e', SURVEY_FILES, ...files,
      ], { cwd: REPOSITORY, encoding: 'utf8', timeout: 120_000 });
      // Before: out of memory at the first probe.
      expect(run.status, run.stderr.slice(-400)).toBe(0);
      const lines = run.stdout.trim().split('\n').map((line) => readChildLine(line));
      expect(lines.slice(0, -1).map((line) => line.verdict)).toEqual(['too_complex', 'incremental', 'too_complex', 'incremental', 'incremental', 'too_complex']);
      // Before: 2.3, 3.4, 9.0 and 2.9 s.
      expect(lines.slice(0, -1).map((line) => (line.seconds ?? 0) < 8)).toEqual(probes.map(() => true));
      // Before: past 3 GB with the mesh.
      expect(lines.at(-1)?.peakMB).toBeLessThan(512);
    } finally {
      rmSync(folder, { recursive: true, force: true });
    }
  });

  // The operators pdf.js would read are counted before it reads them;
  // the walk of its lists had a cap only once they existed (V26-3).
  it('sends a file past the operator budget to the rewrite before pdf.js reads it', async () => {
    // 200,000 operators a page, 1.6 million in all.
    const page = { dictionary: '', data: encodeLatin1('q Q '.repeat(100_000)) };
    const started = process.cpuUsage();
    expect(await verdictOf(pagesPDF(Array.from({ length: 8 }, () => page)))).toBe('too_complex');
    expect(readCPUSeconds(started)).toBeLessThan(4);
  });

  // The marker is drawn once, at the page's own level, under exactly our
  // transform. Its value is drawn at random per probe, so here the random
  // source is set to give a known one.
  it('fails a page whose content draws the marker under another transform', async () => {
    const nonce = (value: number) => <T extends ArrayBufferView | null>(array: T): T => {
      if (array instanceof Uint32Array) array[0] = value;
      return array;
    };
    // The probe draws the sentinel first, then the marker: 100000002.
    const drawMarker = (transform: string) => PDFDocument.load(pagesPDF([{ dictionary: '', data: encodeLatin1(`q ${transform} cm 100000002 w Q`) }]));
    const [moved, kept] = [await drawMarker('1 0 0 1 9 9'), await drawMarker('1 0 0 1 0 0')];
    const random = vi.spyOn(crypto, 'getRandomValues');
    try {
      random.mockImplementationOnce(nonce(1)).mockImplementationOnce(nonce(2));
      expect(await checkStampOrder(moved, false)).toEqual({ reason: 'content_unbalanced' });
      // Inside the caller's form, even under the page's own transform.
      random.mockImplementationOnce(nonce(1)).mockImplementationOnce(nonce(2));
      expect(await checkStampOrder(kept, false)).toEqual({ reason: 'content_unbalanced' });
    } finally {
      random.mockRestore();
    }
    // With the marker drawn at random, the same content passes.
    expect(await checkStampOrder(moved, false)).toEqual({ pushes: [0] });
  });

  // What pdf.js never runs is still decoded into the probe, so the probe
  // holds at most 32 MiB of decoded content in all.
  it('refuses a probe whose forms decode past its total cap, drawn or not', async () => {
    const form = { dictionary: '/Type /XObject /Subtype /Form /BBox [0 0 1 1] /Filter /FlateDecode', data: deflate(new Uint8Array(4 * 1024 * 1024 - 64).fill(0x20)) };
    const names = Array.from({ length: 9 }, (_, index) => `/Fm${String(index)} ${String(6 + index)} 0 R`).join(' ');
    const document = await PDFDocument.load(pagesPDF([{ dictionary: '', data: encodeLatin1('0 0 m') }], `<< /XObject << ${names} >> >>`, Array.from({ length: 9 }, () => form)));
    expect(await checkStampOrder(document, false)).toEqual({ reason: 'too_complex' });
  });

  // verify-26, V26-1 and V26-3: only content pdf.js runs carries the
  // caller's bytes into the probe. Images, font programs, ICC profiles
  // and shading data move no graphics state, and pdf.js would decode
  // them.
  it('carries none of the caller\'s images, font programs, colour profiles or shading data into the probe', async () => {
    const megabytes = (seed: number) => {
      let state = seed;
      return deflate(Uint8Array.from({ length: 2 * 1024 * 1024 }, () => (state = (state * 1103515245 + 12345) % 2147483648) >>> 16));
    };
    const resources = '<< /XObject << /Im1 6 0 R /Fm1 7 0 R >> /Font << /F1 8 0 R >> /Shading << /Sh1 10 0 R >> >>';
    const document = await PDFDocument.load(pagesPDF([{ dictionary: '', data: encodeLatin1('/Im1 Do /Fm1 Do BT /F1 9 Tf (a) Tj ET /Sh1 sh') }], resources, [
      { dictionary: '/Type /XObject /Subtype /Image /Width 1024 /Height 2048 /ColorSpace /DeviceGray /BitsPerComponent 8 /Filter /FlateDecode', data: megabytes(31) },
      { dictionary: '/Type /XObject /Subtype /Form /BBox [0 0 1 1] /Group << /S /Transparency /CS [/ICCBased 11 0 R] >>', data: encodeLatin1('0 0 m') },
      '<< /Type /Font /Subtype /TrueType /BaseFont /Synthetic /FirstChar 97 /LastChar 97 /Widths [500] /FontDescriptor 9 0 R >>',
      '<< /Type /FontDescriptor /FontName /Synthetic /Flags 32 /FontBBox [0 0 1 1] /ItalicAngle 0 /Ascent 1 /Descent 0 /CapHeight 1 /StemV 1 /FontFile2 12 0 R >>',
      { dictionary: '/ShadingType 4 /ColorSpace /DeviceGray /BitsPerCoordinate 8 /BitsPerComponent 8 /BitsPerFlag 8 /Decode [0 1 0 1 0 1] /Filter /FlateDecode', data: megabytes(37) },
      { dictionary: '/N 1 /Filter /FlateDecode', data: megabytes(41) },
      { dictionary: '/Filter /FlateDecode', data: megabytes(43) },
    ]));
    const probe = await buildStampProbe(document);
    const saved = await probe.document.save({ useObjectStreams: false });
    expect(saved.length).toBeLessThan(16 * 1024);
  });
});
