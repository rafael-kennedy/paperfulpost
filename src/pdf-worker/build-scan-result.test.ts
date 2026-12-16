// Plan 0002, unit 5p, Intake sequence step 6, after verify-20: the result
// file keeps nothing a phone appended after a JPEG's end of image (V20-1),
// and /scan/result refuses an image too large to decode and a body past
// the upload cap before holding it (V20-3), including a size hidden in a
// later IHDR or an APNG frame, which pdf-lib's decoder would use
// (verify-22, V22-1). Called on the pdf app in
// process, as the intake-dev Worker calls it through its binding.
import { deflate } from 'pako';
import { describe, expect, it } from 'vitest';
import { MAX_SCAN_BYTES } from '@/files/files-shared';
import { createPDFApp } from '@/pdf-worker/create-pdf-app';
import { PDF_SCAN_HEADER, PDF_WORKER_PATHS } from '@/pdf-worker/pdf-worker-contract';

const pdfApp = createPDFApp();

function latin1(text: string): Uint8Array {
  return Uint8Array.from(text, (character) => character.charCodeAt(0));
}

// A 1x1 JPEG's header segments up to and including its SOS header, from
// the intake test's fixture, with its size in SOF2 at offsets 0x5e (height)
// and 0x60 (width).
const JPEG_HEAD = latin1(atob('/9j/4AAQSkZJRgABAQEASABIAAD/2wBDAP//////////////////////////////////////////////////////////////////////////////////////wgALCAABAAEBAREA/8QAFBABAAAAAAAAAAAAAAAAAAAAAP/aAAgBAQABPxA='));
// Entropy-coded data with a stuffed FF00 and a restart marker, neither of
// which ends the scan.
const SCAN_DATA = [0x12, 0xff, 0x00, 0x34, 0xff, 0xd0, 0x56];
const EOI = [0xff, 0xd9];

function makeJPEG(options: { readonly side?: number; readonly after?: readonly number[]; readonly eoi?: boolean } = {}): Uint8Array {
  const head = JPEG_HEAD.slice();
  const side = options.side ?? 1;
  head.set([side >> 8, side & 0xff, side >> 8, side & 0xff], 0x5e);
  return new Uint8Array([...head, ...SCAN_DATA, ...(options.eoi === false ? [] : EOI), ...(options.after ?? [])]);
}

// What a phone appends after EOI: a second image (MPF or a gain map) with
// its own EXIF block.
const TRAILER_TEXT = 'SYNTHETIC-GPS-TRAILER';
const TRAILER = [0xff, 0xd8, 0xff, 0xe1, 0x00, 0x1d, ...latin1(`Exif\0\0${TRAILER_TEXT}`), 0xff, 0xd9, ...latin1('vendor-trailer')];

// A PNG signature and an IHDR naming the size; nothing past the header is
// read before the size is checked.
function makePNGHeader(width: number, height: number): Uint8Array {
  const size = (value: number) => [value >>> 24, (value >>> 16) & 0xff, (value >>> 8) & 0xff, value & 0xff];
  return new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13, ...latin1('IHDR'), ...size(width), ...size(height), 8, 0, 0, 0, 0, 0, 0, 0, 0]);
}

function uint32(value: number): number[] {
  return [value >>> 24, (value >>> 16) & 0xff, (value >>> 8) & 0xff, value & 0xff];
}

// A PNG chunk. The CRC is left zero: neither the walker nor pdf-lib's
// decoder checks it.
function chunk(type: string, data: readonly number[] = []): number[] {
  return [...uint32(data.length), ...latin1(type), ...data, 0, 0, 0, 0];
}

function ihdr(width: number, height: number): number[] {
  return chunk('IHDR', [...uint32(width), ...uint32(height), 8, 0, 0, 0, 0]);
}

// A whole 2 by 2 grey PNG, with the given chunks between IHDR and IDAT.
function makePNG(between: readonly number[] = [], after: readonly number[] = []): Uint8Array {
  const pixels = deflate(new Uint8Array([0, 0x10, 0x20, 0, 0x30, 0x40]));
  return new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, ...ihdr(2, 2), ...between, ...chunk('IDAT', [...pixels]), ...chunk('IEND'), ...after]);
}

type Source = { readonly kind: 'jpeg' | 'png'; readonly bytes: Uint8Array };

async function buildResult(sources: readonly Source[], header?: unknown): Promise<{ readonly status: number; readonly bytes: Uint8Array }> {
  const instructions = header ?? { sources: sources.map((source) => ({ kind: source.kind, length: source.bytes.length })), pages: sources.map((_source, index) => ({ source: index, page: 1 })) };
  const body = new Uint8Array(sources.reduce((sum, source) => sum + source.bytes.length, 0));
  let offset = 0;
  for (const source of sources) {
    body.set(source.bytes, offset);
    offset += source.bytes.length;
  }
  const response = await pdfApp.request(PDF_WORKER_PATHS.scanResult, { method: 'POST', headers: { [PDF_SCAN_HEADER]: JSON.stringify(instructions) }, body });
  return { status: response.status, bytes: new Uint8Array(await response.arrayBuffer()) };
}

function readText(bytes: Uint8Array): string {
  return new TextDecoder('latin1').decode(bytes);
}

function indexOfBytes(haystack: Uint8Array, needle: readonly number[]): number {
  return readText(haystack).indexOf(readText(new Uint8Array(needle)));
}

describe('scan result from a JPEG', () => {
  it('ends the image at its first EOI after the scan, dropping an appended image, its EXIF and any trailer', async () => {
    const result = await buildResult([{ kind: 'jpeg', bytes: makeJPEG({ after: TRAILER }) }]);
    expect(result.status).toBe(200);
    const text = readText(result.bytes);
    expect([text.includes(TRAILER_TEXT), text.includes('Exif'), text.includes('vendor-trailer')]).toEqual([false, false, false]);
    // The scan data, stuffing and restart included, is kept whole, then EOI.
    expect(indexOfBytes(result.bytes, [...SCAN_DATA, ...EOI])).toBeGreaterThan(0);
  });

  it('refuses a JPEG with no EOI', async () => {
    const result = await buildResult([{ kind: 'jpeg', bytes: makeJPEG({ eoi: false }) }]);
    expect([result.status, JSON.parse(readText(result.bytes))]).toEqual([400, { error: 'ERR_PDF_UNPROCESSABLE', param: 'file' }]);
  });
});

describe('scan result caps', () => {
  it.each([
    ['a PNG of 12,000 by 12,000 pixels', { kind: 'png', bytes: makePNGHeader(12_000, 12_000) }],
    ['a PNG of 3,000 by 3,000 pixels, past the 6 megapixel budget', { kind: 'png', bytes: makePNGHeader(3_000, 3_000) }],
    ['a JPEG 12,000 pixels a side', { kind: 'jpeg', bytes: makeJPEG({ side: 12_000 }) }],
  ] as const)('refuses %s from its header, before decoding it', async (_name, source) => {
    const result = await buildResult([source]);
    expect([result.status, JSON.parse(readText(result.bytes))]).toEqual([400, { error: 'ERR_FILE_TOO_LARGE', param: 'file' }]);
  });

  // pdf-lib's decoder takes the last IHDR's size and inflates each APNG
  // frame at its fcTL size: each probe cost about 300 to 500 MB before
  // the chunks were walked (V22-1).
  it.each([
    ['a second IHDR claiming 8,000 by 8,000 pixels', ihdr(8_000, 8_000)],
    ['an APNG frame of 8,000 by 8,000 pixels', [...chunk('acTL', [...uint32(1), ...uint32(0)]), ...chunk('fcTL', [...uint32(0), ...uint32(8_000), ...uint32(8_000), ...uint32(0), ...uint32(0), 0, 1, 0, 1, 0, 0])]],
  ] as const)('refuses a small PNG with %s', async (_name, between) => {
    const result = await buildResult([{ kind: 'png', bytes: makePNG(between) }]);
    expect([result.status, JSON.parse(readText(result.bytes))]).toEqual([400, { error: 'ERR_UNSUPPORTED_MEDIA_TYPE', param: 'file' }]);
  });

  it('embeds a still PNG, dropping a text chunk and anything after IEND', async () => {
    const result = await buildResult([{ kind: 'png', bytes: makePNG(chunk('tEXt', [...latin1('Comment\0SYNTHETIC-PNG-TEXT')]), [...latin1('png-trailer')]) }]);
    expect(result.status).toBe(200);
    expect([readText(result.bytes).includes('SYNTHETIC-PNG-TEXT'), readText(result.bytes).includes('png-trailer')]).toEqual([false, false]);
  });

  it('refuses files that together pass the upload cap, by their header and by the body itself', async () => {
    const half = { kind: 'png', length: MAX_SCAN_BYTES / 2 + 1 };
    const byHeader = await buildResult([], { sources: [half, half], pages: [{ source: 0, page: 1 }] });
    expect(JSON.parse(readText(byHeader.bytes))).toEqual({ error: 'ERR_FILE_TOO_LARGE', param: 'file' });
    // A header that understates the body: reading stops at the cap.
    const long = { kind: 'png' as const, bytes: new Uint8Array(MAX_SCAN_BYTES + 1) };
    const byBody = await buildResult([long], { sources: [{ kind: 'png', length: 1 }], pages: [{ source: 0, page: 1 }] });
    expect(JSON.parse(readText(byBody.bytes))).toEqual({ error: 'ERR_FILE_TOO_LARGE', param: 'file' });
  });
});
