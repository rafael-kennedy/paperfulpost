// Plan 0002, Revision: streaming upload and incremental stamping, Security
// analysis, item 4 (verify-26). What pdf.js's reading of the stamp probe
// costs at upload, and the probe's rules that no stamped file can show:
// the marker, the caps in front of pdf.js and what the probe leaves out.
import { spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { constants as zlibConstants, deflateRawSync } from 'node:zlib';
import path from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import { deflate } from 'pako';
import { PDFDocument } from 'pdf-lib';
import { getResolvedPDFJS } from 'unpdf';
import { buildStampProbe, PROBE_MARKER_MATRIX, PROBE_PUSHES } from '@/pdf-worker/build-stamp-probe';
import { checkPageList, checkStampOrder } from '@/pdf-worker/check-stamp-order';
import { createPDFApp } from '@/pdf-worker/create-pdf-app';
import { createPDFWorkerClient } from '@/pdf-worker/pdf-worker-contract';
import { cpuBudget, readCPUSeconds } from '@/test-utils/cpu-budget';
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

const TILING = '/Type /Pattern /PatternType 1 /PaintType 1 /TilingType 1 /BBox [0 0 10 10] /XStep 10 /YStep 10';

// verify-27, V27-3 (a): tiling cells nested depth deep, each selecting
// the next ten times: pdf.js names one cached list ten times. innermost:
// the last cell's content.
function nestedCells(depth: number, innermost = '0 0 1 1 re f'): Uint8Array {
  const cells = Array.from({ length: depth }, (_, index) => {
    const last = index === depth - 1;
    const next = `/P${String(index + 2)}`;
    const content = last ? innermost : `/Pattern cs ${Array.from({ length: 10 }, (_, at) => `${next} scn ${String(at)} 0 1 1 re f`).join(' ')}`;
    return { dictionary: `${TILING} /Resources << ${last ? '' : `/Pattern << ${next} ${String(7 + index)} 0 R >>`} >>`, data: encodeLatin1(content) };
  });
  return pagesPDF([{ dictionary: '', data: encodeLatin1('/Pattern cs /P1 scn 0 0 100 100 re f') }], '<< /Pattern << /P1 6 0 R >> >>', cells);
}

// verify-27, V27-3 (b): a 70 KiB cell named by a small form drawn draws
// times: pdf.js builds the cell in each draw. name: how the content
// spells /F (verify-29, V29-3: #46 is F, as pdf.js decodes it).
function cellInForm(draws: number, name = '/F'): Uint8Array {
  return pagesPDF([{ dictionary: '', data: encodeLatin1(`${name} Do\n`.repeat(draws)) }], '<< /XObject << /F 6 0 R >> >>', [
    { dictionary: '/Type /XObject /Subtype /Form /BBox [0 0 10 10] /Resources << /Pattern << /C 7 0 R >> >>', data: encodeLatin1('/Pattern cs /C scn 0 0 1 1 re f') },
    { dictionary: `${TILING} /Resources << >> /Filter /FlateDecode`, data: paths(70 * 1024) },
  ]);
}

const SOFT_MASK = '/ExtGState << /GS0 << /Type /ExtGState /SMask << /Type /Mask /S /Luminosity /G 6 0 R >> >> >>';
const GROUP = '/Type /XObject /Subtype /Form /BBox [0 0 612 792] /Group << /S /Transparency /CS /DeviceGray >>';

// verify-28, V28-2: pdf.js builds a soft mask group again at each gs
// that sets it. A 100 KiB group set 100 times, and a small group
// selecting a 70 KiB cell set 100 times.
function softMaskRepeated(cell: boolean): Uint8Array {
  const page = { dictionary: '/Filter /FlateDecode', data: deflate('/GS0 gs 0 0 1 1 re f\n'.repeat(100)) };
  if (!cell) return pagesPDF([page], `<< ${SOFT_MASK} >>`, [{ dictionary: `${GROUP} /Resources << >> /Filter /FlateDecode`, data: paths(100 * 1024) }]);
  return pagesPDF([page], `<< ${SOFT_MASK} >>`, [{ dictionary: `${GROUP} /Resources << /Pattern << /C 7 0 R >> >>`, data: encodeLatin1('/Pattern cs /C scn 0 0 1 1 re f') },
    { dictionary: `${TILING} /Resources << >> /Filter /FlateDecode`, data: paths(70 * 1024) }]);
}

// verify-28, V28-3: one /XObject map of 10,000 names shared by the
// resources of 1,000 forms was copied once per form, 10 million entries.
function sharedResourceMap(): Uint8Array {
  const names = Array.from({ length: 10_000 }, (_, index) => `/N${String(index)} ${String(7 + Math.min(index, 999))} 0 R`).join(' ');
  return pagesPDF([{ dictionary: '', data: encodeLatin1('0 0 1 1 re f') }], '<< /XObject 6 0 R >>', [`<< ${names} >>`,
    ...Array.from({ length: 1000 }, () => ({ dictionary: '/Type /XObject /Subtype /Form /BBox [0 0 1 1] /Resources << /XObject 6 0 R >>', data: encodeLatin1('0 0 1 1 re f') }))]);
}

// verify-29, V29-1: a cell of path operators that pdf.js builds and then
// rejects (dictionary: what its own lacks or gets wrong), selected
// selections times on one page. pdf.js keeps no cell it rejects, so it
// builds it again at every scn.
function rejectedCell(at: { readonly kiB: number; readonly selections: number; readonly dictionary: string }): Uint8Array {
  return pagesPDF([{ dictionary: '', data: encodeLatin1(`/Pattern cs ${'/P scn 0 0 1 1 re f '.repeat(at.selections)}`) }], '<< /Pattern << /P 6 0 R >> >>', [
    { dictionary: `/Type /Pattern /PatternType 1 ${at.dictionary} /Resources << >> /Filter /FlateDecode`, data: paths(at.kiB * 1024) }]);
}
const CELL_PARTS = { box: '/BBox [0 0 10 10]', steps: '/XStep 10 /YStep 10', types: '/PaintType 1 /TilingType 1' } as const;

// verify-29, V29-2: one page setting each of count Type 1 fonts, which
// pdf.js translates and keeps for the document, about 20 KB of heap each.
function manyFonts(count: number): Uint8Array {
  const names = Array.from({ length: count }, (_, index) => `/F${String(index)} ${String(6 + index)} 0 R`).join(' ');
  const shows = Array.from({ length: count }, (_, index) => `/F${String(index)} 1 Tf (a) Tj`).join('\n');
  return pagesPDF([{ dictionary: '/Filter /FlateDecode', data: deflate(`BT 10 10 Td\n${shows}\nET`) }], `<< /Font << ${names} >> >>`,
    Array.from({ length: count }, (_, index) => `<< /Type /Font /Subtype /Type1 /BaseFont /Synthetic${String(index)} >>`));
}

// verify-30, V30-1: fonts fonts on one page, each naming one shared
// array of entries entries: an encoding's /Differences or /Widths. pdf.js
// reads the array again for each font that names it.
function sharedFontArrays(at: { readonly array: 'differences' | 'widths'; readonly entries: number; readonly fonts: number; readonly type3?: boolean }): Uint8Array {
  const shared = at.array === 'differences' ? `<< /Type /Encoding /Differences [0 ${'/a '.repeat(at.entries)}] >>` : `[${'500 '.repeat(at.entries)}]`;
  const named = at.array === 'differences' ? '/Encoding 6 0 R' : '/FirstChar 0 /LastChar 255 /Widths 6 0 R';
  const font = at.type3 === true
    ? `<< /Type /Font /Subtype /Type3 /FontBBox [0 0 1000 1000] /FontMatrix [0.001 0 0 0.001 0 0] /Resources << >> /CharProcs << /a 7 0 R >> ${named} >>`
    : `<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica ${named} >>`;
  const names = Array.from({ length: at.fonts }, (_, index) => `/F${String(index)} ${String(8 + index)} 0 R`).join(' ');
  const shows = Array.from({ length: at.fonts }, (_, index) => `/F${String(index)} 12 Tf (a) Tj`).join(' ');
  return pagesPDF([{ dictionary: '', data: encodeLatin1(`BT 100 100 Td ${shows} ET`) }], `<< /Font << ${names} >> >>`,
    [shared, { dictionary: '', data: encodeLatin1('1000 0 d0 0 0 1 1 re f') }, ...Array.from({ length: at.fonts }, () => font)]);
}

// verify-31, V31-1: progressive JPEG parts as Pillow writes a gray frame
// of 7,000 or 16,000 pixels a side at quality 10: the header to the frame
// (SOF2), the Huffman table of the first AC scan, and that scan, one
// end-of-band run per 32,767 blocks. Each repeat of the scan makes
// pdf.js's JpegImage walk every block of the frame again.
const JPEG_PARTS = {
  7000: {
    head: '/9j/4AAQSkZJRgABAQAAAQABAAD/2wBDAFA3PEY8MlBGQUZaVVBfeMiCeG5uePWvuZHI////////////////////////////////////////////////////wgALCBtYG1gBAREA',
    table: '/8QAFRABAQAAAAAAAAAAAAAAAAAA4NA=',
    scan: '/9oACAEBAAEFAn/+/wD9/wD7/wD3/wDv/wDf/wC//wB//v8A/f8A+/8A9/8A7/8A3/8Av/8Af/7/AP3/APv/APf/AO//AN//AM7Q',
  },
  16000: {
    head: '/9j/4AAQSkZJRgABAQAAAQABAAD/2wBDAFA3PEY8MlBGQUZaVVBfeMiCeG5uePWvuZHI////////////////////////////////////////////////////wgALCD6APoABAREA',
    table: '/8QAFRABAQAAAAAAAAAAAAAAAAAA4LA=',
    scan: `/9oACAEBAAEFAn/+${'/wD9/wD7/wD3/wDv/wDf/wC//wB//v8A/f8A+/8A9/8A7/8A3/8Av/8Af/7/AP3/APv/APf/AO//AN//AL//AH/+'.repeat(6)}/wD9/wD7/wD3/wDv/wDf/wC//wB//v8A/f8A+/8A9/8A7/8A3/8Av/8Af/7/AP3/APv/APf/AO//AN//AL//AH/+/wD+L18=`,
  },
} as const;

function joinBytes(parts: readonly Uint8Array[]): Uint8Array {
  const joined = new Uint8Array(parts.reduce((sum, part) => sum + part.length, 0));
  let at = 0;
  for (const part of parts) {
    joined.set(part, at);
    at += part.length;
  }
  return joined;
}

const decodeBase64 = (text: string): Uint8Array => Uint8Array.from(atob(text), (character) => character.charCodeAt(0));

function scanBomb(side: 7000 | 16000, scans: number): Uint8Array {
  const parts = JPEG_PARTS[side];
  const scan = decodeBase64(parts.scan);
  return joinBytes([decodeBase64(parts.head), decodeBase64(parts.table), ...Array.from({ length: scans }, () => scan), Uint8Array.of(0xff, 0xd9)]);
}

// A Flate stream of megabytes of zero bytes, about 1 KB a megabyte: one
// flushed block repeated, then an empty last block and the checksum.
function zeroFlate(megabytes: number): Uint8Array {
  const block = deflateRawSync(new Uint8Array(1024 * 1024), { level: 9, finishFlush: zlibConstants.Z_SYNC_FLUSH });
  const checksum = (megabytes * 1024 * 1024) % 65_521;
  return joinBytes([Uint8Array.of(0x78, 0x9c), ...Array.from({ length: megabytes }, () => block), Uint8Array.of(0x03, 0x00, (checksum >>> 8) & 0xff, checksum & 0xff, 0, 1)]);
}

// pages pages of a line of text and an inline image of data under the
// dictionary given.
function inlineImagePDF(at: { readonly dictionary: string; readonly data: Uint8Array; readonly pages?: number }): Uint8Array {
  const content = joinBytes([encodeLatin1(`BT /F1 12 Tf 72 700 Td (Offer letter) Tj ET\nq 10 0 0 10 100 100 cm\nBI ${at.dictionary} ID `), at.data, encodeLatin1('\nEI\nQ\n')]);
  return pagesPDF(Array.from({ length: at.pages ?? 1 }, () => ({ dictionary: '', data: content })), '<< /Font << /F1 << /Type /Font /Subtype /Type1 /BaseFont /Helvetica >> >> >>');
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
  const verdict = await client.surveyPDF(new Blob([readFileSync(file)]).stream(), 'file').then(
    (answer) => (answer.verdict === 'rewrite' ? answer.reason : answer.verdict),
    (error) => error.code ?? 'failed',
  );
  const used = process.cpuUsage(started);
  console.log(JSON.stringify({ verdict, seconds: (used.user + used.system) / 1e6 }));
}
console.log(JSON.stringify({ peakMB: process.resourceUsage().maxRSS / 1024 }));
`;

type ChildLine = { readonly verdict?: string; readonly seconds?: number; readonly peakMB?: number };

function readChildLine(line: string): ChildLine {
  const parsed: unknown = JSON.parse(line);
  return typeof parsed === 'object' && parsed !== null ? parsed : {};
}

// Surveys each probe in a Node process held to the pdf Worker's 128 MB
// of heap: a line for each probe, then the process's peak.
function surveyInChild(probes: readonly Uint8Array[]): { readonly status: number | null; readonly stderr: string; readonly lines: ChildLine[] } {
  const folder = mkdtempSync(path.join(tmpdir(), 'pfp-probe-cost-'));
  try {
    const files = probes.map((bytes, index) => {
      const file = path.join(folder, `${String(index)}.pdf`);
      writeFileSync(file, bytes);
      return file;
    });
    const run = spawnSync(process.execPath, [
      '--max-old-space-size=128', '--experimental-strip-types', '--no-warnings', '--import', './scripts/register-alias.mjs', '--input-type=module', '-e', SURVEY_FILES, ...files,
    ], { cwd: REPOSITORY, encoding: 'utf8', timeout: CHILD_TEST_TIMEOUT - 30_000 });
    return { status: run.status, stderr: run.stderr, lines: run.stdout.trim().split('\n').filter((line) => line !== '').map((line) => readChildLine(line)) };
  } finally {
    rmSync(folder, { recursive: true, force: true });
  }
}

// Each probe's CPU time in the child against its budget in seconds on
// the reference machine (src/test-utils/cpu-budget.ts): 'ok', or what it
// cost. CPU time, not wall time, so a loaded runner moves it little.
function checkBudgets(lines: readonly ChildLine[], budgets: readonly number[]): string[] {
  return budgets.map((budget, index) => {
    const seconds = lines[index]?.seconds ?? Number.POSITIVE_INFINITY;
    return seconds < cpuBudget(budget) ? 'ok' : `${seconds.toFixed(2)} s against ${cpuBudget(budget).toFixed(2)} s`;
  });
}

// Wall time for a test that surveys in a child: several times what the
// probes cost a loaded 2-vCPU runner. The CPU budgets are the alarm.
const CHILD_TEST_TIMEOUT = 180_000;

describe('the stamp probe', () => {
  // verify-26, V26-3: uploads of kilobytes took pdf.js past a gigabyte:
  // every page's operator list kept, tiling cells and mesh shadings
  // uncharged. The survey runs in a Node process held to the pdf Worker's
  // 128 MB of heap, as workerd holds it (old space: operator lists), and
  // its peak resident size bounds what it holds outside the heap (mesh
  // data).
  it('surveys 6 and 16 pages of path operators, a 3.9 MiB pattern cell, a 32 MiB mesh shading, Type 3 glyphs, nested cells, a cell in a repeated form, repeated soft mask groups and a shared resource map within 128 MB of heap and their CPU budgets', () => {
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
    const probes = [cell, pathPages(6), pathPages(16), mesh, glyphs(900, 280), glyphs(1500, 10), softMaskRepeated(false), softMaskRepeated(true), sharedResourceMap(), nestedCells(4, PATH_LINE.repeat(2000)), nestedCells(9), nestedCells(10), cellInForm(300)];
    // The shared map is 320 KB; the rest are under 160 KiB.
    expect(Math.max(...probes.map((bytes) => bytes.length))).toBeLessThan(400 * 1024);
    const run = surveyInChild(probes);
    // Before: out of memory at the first probe.
    expect(run.status, run.stderr.slice(-400)).toBe(0);
    const { lines } = run;
    expect(lines.slice(0, -1).map((line) => line.verdict)).toEqual(['too_complex', 'incremental', 'too_complex', 'incremental', 'incremental', 'too_complex', 'too_complex', 'too_complex', 'incremental', 'incremental', 'too_complex', 'too_complex', 'too_complex']);
    // The first six were out of heap before (with more heap 2.3, 3.4, 9.0
    // and 2.9 s), which the status and peak catch; their budgets, about 3x
    // their cost now, catch a read that stops being bounded. The soft
    // mask groups and the shared map (before: out of heap; with more heap
    // 4.1 s, 3.5 s and 15 s); the four cells deep, each list walked once
    // (with a walk per naming, 6 million operators); before: 24 s and
    // 233 s for the deeper nests, 9.8 s and 3 GB for the form.
    const budgets = [3, 20, 20, 1, 6, 4, 0.5, 0.5, 3, 0.5, 0.5, 0.5, 0.5];
    expect(checkBudgets(lines, budgets)).toEqual(probes.map(() => 'ok'));
    // Before: past 3 GB with the mesh.
    expect(lines.at(-1)?.peakMB).toBeLessThan(512);
  }, CHILD_TEST_TIMEOUT);

  // verify-29: a 900 KiB cell pdf.js rebuilt at each of 1,000 scn (V29-1;
  // before: 175 s), 10,000 fonts pdf.js keeps, 1.1 MB or 190 KB with
  // object streams (V29-2; before: out of heap), and a form drawn by a
  // #xx-escaped name 300 times that selects a 70 KiB cell each time
  // (V29-3: the escape decoded as pdf.js does, or the draws go
  // uncharged).
  it('surveys a rejected cell selected 1,000 times, 10,000 fonts and a form drawn by an escaped name within 128 MB of heap and their CPU budgets', async () => {
    const fonts = manyFonts(10_000);
    const packed = await (await PDFDocument.load(fonts)).save({ useObjectStreams: true });
    const probes = [rejectedCell({ kiB: 900, selections: 1000, dictionary: `${CELL_PARTS.box} ${CELL_PARTS.types}` }), fonts, packed, cellInForm(300, '/#46')];
    // 22 KB, 1.1 MB, 188 KB and 4 KB.
    expect(probes.map((bytes) => bytes.length < 1200 * 1024)).toEqual([true, true, true, true]);
    expect(packed.length).toBeLessThan(256 * 1024);
    const run = surveyInChild(probes);
    expect(run.status, run.stderr.slice(-400)).toBe(0);
    expect(run.lines.slice(0, -1).map((line) => line.verdict)).toEqual(['too_complex', 'ERR_PDF_UNPROCESSABLE', 'ERR_PDF_UNPROCESSABLE', 'too_complex']);
    // The fonts were out of heap before, which the status catches.
    expect(checkBudgets(run.lines, [2, 4, 4, 0.5])).toEqual(probes.map(() => 'ok'));
  }, CHILD_TEST_TIMEOUT);

  // verify-30, V30-1: 199 fonts naming one /Differences of 20,000 names
  // (88 KB) or one /Widths of 100,000 (433 KB), which pdf.js read again
  // for each font, Type 1 or Type 3 (before: out of heap on both paths,
  // and 2.6 to 3.0 s with more heap). The execution graph charges each
  // font's entries on the analysis copy before pdf.js reads it, and the
  // same arrays a little under its entry cap pass.
  it('surveys fonts sharing one large /Differences or /Widths within 128 MB of heap and their CPU budgets', () => {
    const probes = [
      sharedFontArrays({ array: 'differences', entries: 20_000, fonts: 199 }), sharedFontArrays({ array: 'widths', entries: 100_000, fonts: 199 }),
      sharedFontArrays({ array: 'differences', entries: 20_000, fonts: 199, type3: true }), sharedFontArrays({ array: 'widths', entries: 100_000, fonts: 199, type3: true }),
      sharedFontArrays({ array: 'differences', entries: 1300, fonts: 199 }), sharedFontArrays({ array: 'widths', entries: 1300, fonts: 199 }),
    ];
    expect(probes.map((bytes) => Math.round(bytes.length / 1024))).toEqual([86, 423, 102, 439, 31, 38]);
    const run = surveyInChild(probes);
    expect(run.status, run.stderr.slice(-400)).toBe(0);
    const refused = 'ERR_PDF_UNPROCESSABLE';
    expect(run.lines.slice(0, -1).map((line) => line.verdict)).toEqual([refused, refused, refused, refused, 'incremental', 'incremental']);
    expect(checkBudgets(run.lines, [1.5, 1.5, 1.5, 1.5, 4, 4])).toEqual(probes.map(() => 'ok'));
  }, CHILD_TEST_TIMEOUT);

  // verify-31, V31-1: with maxImageSize 1, pdf.js decoded an inline image
  // declared 1 x 1 at the size its JPEG frame claims (before: sb16k-10,
  // 4 KB, 490 MB; sb7k-1000, 76 KB, 4.6 s; the 1.1 MB three-page file
  // 64 s); and at maxImageSize 0 an image mask with a negative width
  // still reads its whole stream (before: 256 MB of zeros in 260 KB of
  // Flate, 740 MB). The probe refuses the mask before pdf.js runs. At
  // maxImageSize 0 every image declared 1 x 1 (the JPEGs, and the same
  // mask 1 x 1) is dropped by pdf.js unread, so they stay incremental
  // (verify-32, V32-1; at maxImageSize 1 the mask took 740 MB). The heap
  // and time bounds are the alarm, whatever the verdicts.
  it('surveys inline images pdf.js would decode past their declared size within 128 MB of heap and their CPU budgets', () => {
    const jpeg = '/W 1 /H 1 /CS /G /BPC 8 /F /DCT';
    const probes = [
      inlineImagePDF({ dictionary: jpeg, data: scanBomb(16_000, 10) }), inlineImagePDF({ dictionary: jpeg, data: scanBomb(7000, 1000) }),
      inlineImagePDF({ dictionary: jpeg, data: scanBomb(7000, 5000), pages: 3 }), inlineImagePDF({ dictionary: '/IM true /W -1 /H 1 /F /Fl', data: zeroFlate(256) }),
      inlineImagePDF({ dictionary: '/IM true /W 1 /H 1 /F /Fl', data: zeroFlate(256) }),
    ];
    expect(probes.map((bytes) => Math.round(bytes.length / 1024))).toEqual([5, 74, 1100, 260, 260]);
    const run = surveyInChild(probes);
    expect(run.status, run.stderr.slice(-400)).toBe(0);
    expect(run.lines.slice(0, -1).map((line) => line.verdict)).toEqual(['incremental', 'incremental', 'incremental', 'too_complex', 'incremental']);
    expect(checkBudgets(run.lines, [0.5, 0.5, 0.5, 0.5, 0.5])).toEqual(probes.map(() => 'ok'));
    expect(run.lines.at(-1)?.peakMB).toBeLessThan(320);
  }, CHILD_TEST_TIMEOUT);

  // verify-30, V30-1: the probe keeps an encoding and /Widths only in a
  // Type 3 font, whose encoding chooses the glyph each code runs, and the
  // graph charges them per font, so shared arrays that the analysis copy
  // never saw are refused before pdf.js reads them; in a Type 1 font they
  // are left out and choose nothing.
  it('refuses in the probe Type 3 fonts sharing one large /Differences or /Widths, and leaves them out of other fonts', async () => {
    const results = await Promise.all([true, false].flatMap((type3) => (['differences', 'widths'] as const).map(async (array) => {
      const checked = await checkStampOrder(await PDFDocument.load(sharedFontArrays({ array, entries: 20_000, fonts: 199, type3 })), false);
      return 'reason' in checked ? checked.reason : checked.pushes;
    })));
    expect(results).toEqual(['too_complex', 'too_complex', [0], [0]]);
  });

  // verify-29, V29-1: pdf.js 6.5.438 builds a cell's list, then rejects
  // the cell (getTilingPatternIR) without keeping it, so each scn builds
  // it again, and then draws nothing for it. Such a cell is refused on
  // both paths, whichever check fails.
  it('refuses on both paths a tiling cell pdf.js would build again at every scn', async () => {
    const dictionaries = {
      valid: `${CELL_PARTS.box} ${CELL_PARTS.steps} ${CELL_PARTS.types}`,
      noXStep: `${CELL_PARTS.box} /YStep 10 ${CELL_PARTS.types}`,
      textYStep: `${CELL_PARTS.box} /XStep 10 /YStep (10) ${CELL_PARTS.types}`,
      flatBox: `/BBox [0 0 10 0] ${CELL_PARTS.steps} ${CELL_PARTS.types}`,
      shortBox: `/BBox [0 0 10] ${CELL_PARTS.steps} ${CELL_PARTS.types}`,
      fractionalPaintType: `${CELL_PARTS.box} ${CELL_PARTS.steps} /PaintType 1.5 /TilingType 1`,
      noTilingType: `${CELL_PARTS.box} ${CELL_PARTS.steps} /PaintType 1`,
    };
    const results = await Promise.all(Object.entries(dictionaries).map(async ([name, dictionary]) => {
      const bytes = rejectedCell({ kiB: 1, selections: 2, dictionary });
      const rewrite = await checkStampOrder(await PDFDocument.load(bytes), false);
      return [name, { survey: await verdictOf(bytes), rewrite: 'reason' in rewrite ? rewrite.reason : 'accepted' }] as const;
    }));
    const refused = { survey: 'too_complex', rewrite: 'too_complex' };
    expect(Object.fromEntries(results)).toEqual({
      valid: { survey: 'incremental', rewrite: 'accepted' }, noXStep: refused, textYStep: refused, flatBox: refused, shortBox: refused, fractionalPaintType: refused, noTilingType: refused,
    });
  });

  // verify-29, V29-2: pdf.js keeps every font it sets for the document,
  // so the fonts a page may set are capped at 200, and those of the whole
  // document at 1,000: six pages of 199 distinct fonts each pass the
  // first and not the second.
  it('refuses more distinct fonts than a page or a document may set', async () => {
    const fontPages = (pages: number, perPage: number) => {
      const fonts = Array.from({ length: pages * perPage }, (_, index) => `<< /Type /Font /Subtype /Type1 /BaseFont /Synthetic${String(index)} >>`);
      const contents = Array.from({ length: pages }, () => {
        const names = Array.from({ length: perPage }, (_, index) => `/F${String(index)} 1 Tf (a) Tj`).join(' ');
        return { dictionary: '', data: encodeLatin1(`BT 10 10 Td ${names} ET`) };
      });
      const firstFont = 4 + 2 * pages;
      const kids = contents.map((_, index) => `${String(4 + 2 * index)} 0 R`).join(' ');
      return makeRawPDF(['<< /Type /Catalog /Pages 2 0 R >>', `<< /Type /Pages /Kids [${kids}] /Count ${String(pages)} >>`, '<< >>',
        ...contents.flatMap((content, page) => {
          const map = Array.from({ length: perPage }, (_, index) => `/F${String(index)} ${String(firstFont + page * perPage + index)} 0 R`).join(' ');
          return [`<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font << ${map} >> >> /Contents ${String(5 + 2 * page)} 0 R >>`, content];
        }), ...fonts]);
    };
    const verdicts = await Promise.all([fontPages(1, 200), fontPages(1, 201), fontPages(5, 199), fontPages(6, 199)].map(async (bytes) => verdictOf(bytes).catch((error: unknown) => (error as { code?: string }).code)));
    expect(verdicts).toEqual(['incremental', 'ERR_PDF_UNPROCESSABLE', 'incremental', 'ERR_PDF_UNPROCESSABLE']);
  });

  // The operators pdf.js would read are counted before it reads them;
  // the walk of its lists had a cap only once they existed (V26-3).
  it('sends a file past the operator budget to the rewrite before pdf.js reads it', async () => {
    // 200,000 operators a page, 1.6 million in all.
    const page = { dictionary: '', data: encodeLatin1('q Q '.repeat(100_000)) };
    const started = process.cpuUsage();
    expect(await verdictOf(pagesPDF(Array.from({ length: 8 }, () => page)))).toBe('too_complex');
    expect(readCPUSeconds(started)).toBeLessThan(cpuBudget(4));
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

  // verify-27, V27-5: the marker is counted, so a page whose list never
  // reaches it (pdf.js stopped before our own content's end) fails.
  it('fails a page whose operator list has the marker other than once', async () => {
    const { OPS } = await getResolvedPDFJS();
    const probe = { sentinel: 100_000_001, marker: 100_000_002 };
    const page = (markers: number) => {
      const steps: [number, unknown][] = [
        ...Array.from({ length: PROBE_PUSHES + 1 }, (): [number, unknown] => [OPS.save, null]),
        [OPS.paintFormXObjectBegin, [[1, 0, 0, 1, 0, 0], [0, 0, 612, 792]]], [OPS.setLineWidth, [probe.sentinel]], [OPS.paintFormXObjectEnd, []],
        ...Array.from({ length: PROBE_PUSHES + 1 }, (): [number, unknown] => [OPS.restore, null]),
        ...Array.from({ length: markers }, (): [number, unknown][] => [[OPS.save, null], [OPS.transform, [...PROBE_MARKER_MATRIX]], [OPS.setLineWidth, [probe.marker]], [OPS.restore, null]]).flat(),
      ];
      return { fnArray: steps.map(([fn]) => fn), argsArray: steps.map(([, args]) => args) };
    };
    expect([1, 0, 2].map((markers) => checkPageList(page(markers), { ops: OPS, probe }))).toEqual([{ pushes: [0] }, { reason: 'content_unbalanced' }, { reason: 'content_unbalanced' }]);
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
