// The probe pdf.js runs to see where our stamp would be drawn (plan 0002,
// Revision: streaming upload and incremental stamping, Security analysis,
// item 4; verify-25). Verify-21 to verify-25 found, round after round,
// that our own reading of the caller's content disagreed with pdf.js's
// (inline images, repeated forms and glyphs), so the states pdf.js pops
// are no longer predicted: pdf.js runs this probe, and check-stamp-order.ts
// reads its operator list.
//
// Each page of the probe is the stamped page's own scaffold: q, then
// PROBE_PUSHES more q, the caller's page content in a form (/PfpPage, as
// the tail and the full rewrite draw it), the restores, and then, where
// the stamp goes, a marker: a transform and a line width no caller can
// guess. The page's content and every stream pdf.js runs in the page's
// graphics state stack (forms, soft mask groups, Type 3 glyphs, tiling
// pattern cells) end with a sentinel line width, also unguessable, so the
// check can tell that pdf.js read each one to its end: a resource the
// skeleton dropped (a function, a color space) can stop pdf.js inside a
// stream, and the restores after that point would then go unseen.
//
// What pdf.js could spend unbounded work on is kept out, since it now
// reads the caller's content as sent, not the analysis copy: font
// programs, CMaps and CIDToGIDMap are dropped (glyph shapes and codes
// move no graphics state), images become stubs (the probe is read with
// maxImageSize 0, so none is decoded), and content is decoded under the
// page content caps and charged (measure-content-streams.ts) before
// pdf.js runs.
import { PDFArray, PDFDict, PDFDocument, PDFName, PDFNumber, PDFRawStream, PDFRef, type PDFContext, type PDFObject } from 'pdf-lib';
import { decodeStreamBounded } from '@/pdf-worker/decode-stream-bounded';
import { MAX_PAGE_CONTENT_BYTES } from '@/pdf-worker/measure-content-streams';
import { readPageFrame, type Matrix } from '@/pdf-worker/page-frame';
import { MAX_SURPLUS_RESTORES } from '@/pdf-worker/pdf-worker-contract';
import { readDecodedContent } from '@/pdf-worker/read-form-content';

// As many as the tail may push, so pdf.js's canvas never runs out of
// states to pop within the limit.
export const PROBE_PUSHES = MAX_SURPLUS_RESTORES;
// Where the marker is drawn: our own transform, which only a restore of
// every state the caller popped into leaves exact.
export const PROBE_MARKER_MATRIX: Matrix = [2, 0, 0, 3, 5, 7];
export const PROBE_FORM_NAME = 'PfpPage';
// Content decoded for the probe in all: page content and side content
// caps together (build-skeleton.ts, measure-content-streams.ts).
const MAX_PROBE_CONTENT_BYTES = 8 * MAX_PAGE_CONTENT_BYTES;

export type StampProbe = { readonly document: PDFDocument; readonly sentinel: number; readonly marker: number };

const PROBE_REFUSED = Symbol('probe-refused');

function refuseProbe(): never {
  // eslint-disable-next-line @typescript-eslint/only-throw-error -- a private sentinel, caught by checkStampOrder
  throw PROBE_REFUSED;
}

// How a value is reached: glyph maps hold content streams by glyph name.
type Reach = 'plain' | 'glyph_map' | 'content';

type Copy = {
  readonly source: PDFContext;
  readonly target: PDFContext;
  readonly refs: Map<string, PDFRef>;
  readonly queue: { readonly from: PDFRef; readonly to: PDFRef; readonly reach: Reach }[];
  readonly ending: Uint8Array;
  decoded: number;
};

const NAMES = {
  Subtype: PDFName.of('Subtype'), Form: PDFName.of('Form'), Image: PDFName.of('Image'), PatternType: PDFName.of('PatternType'),
  Encoding: PDFName.of('Encoding'), CharProcs: PDFName.of('CharProcs'), Resources: PDFName.of('Resources'),
} as const;
const DROPPED_KEYS: ReadonlySet<PDFName> = new Set(['FontFile', 'FontFile2', 'FontFile3', 'CIDToGIDMap', 'ToUnicode'].map((key) => PDFName.of(key)));
const STREAM_KEYS: ReadonlySet<PDFName> = new Set(['Length', 'Filter', 'DecodeParms', 'DL', 'F', 'FFilter', 'FDecodeParms'].map((key) => PDFName.of(key)));

// A random integer of nine digits, written and read back exactly.
function createNonce(): number {
  const [value = 0] = crypto.getRandomValues(new Uint32Array(1));
  return 100_000_000 + (value % 800_000_000);
}

function encodeText(text: string): Uint8Array {
  return Uint8Array.from(text, (character) => character.charCodeAt(0) & 0xff);
}

function childReach(reach: Reach, key: PDFName): Reach {
  if (reach === 'glyph_map') return 'content';
  return key === NAMES.CharProcs ? 'glyph_map' : 'plain';
}

function copyRef(copy: Copy, ref: PDFRef, reach: Reach): PDFRef {
  const key = `${ref.tag}:${reach}`;
  const known = copy.refs.get(key);
  if (known !== undefined) return known;
  const to = copy.target.nextRef();
  copy.refs.set(key, to);
  copy.queue.push({ from: ref, to, reach });
  return to;
}

function copyDict(copy: Copy, dict: PDFDict, reach: Reach): PDFDict {
  const copied = copy.target.obj({});
  for (const [key, value] of dict.entries()) {
    if (DROPPED_KEYS.has(key)) continue;
    // A CMap names composite font codes; any codes will do here.
    if (key === NAMES.Encoding && copy.source.lookup(value) instanceof PDFRawStream) copied.set(key, PDFName.of('Identity-H'));
    else copied.set(key, copyValue(copy, value, childReach(reach, key)));
  }
  return copied;
}

function streamDict(copy: Copy, dict: PDFDict, reach: Reach): PDFDict {
  const copied = copyDict(copy, dict, reach);
  for (const key of STREAM_KEYS) copied.delete(key);
  return copied;
}

function decodeContent(copy: Copy, stream: PDFRawStream): Uint8Array {
  let decoded: Uint8Array;
  try {
    decoded = decodeStreamBounded(stream, MAX_PAGE_CONTENT_BYTES);
  } catch {
    return refuseProbe();
  }
  copy.decoded += decoded.length;
  if (copy.decoded > MAX_PROBE_CONTENT_BYTES) refuseProbe();
  return decoded;
}

function endContent(copy: Copy, content: Uint8Array): Uint8Array {
  const ended = new Uint8Array(content.length + copy.ending.length);
  ended.set(content);
  ended.set(copy.ending, content.length);
  return ended;
}

function isContentStream(stream: PDFRawStream, reach: Reach): boolean {
  return reach === 'content' || stream.dict.get(NAMES.Subtype) === NAMES.Form || stream.dict.get(NAMES.PatternType) instanceof PDFNumber;
}

function copyStream(copy: Copy, stream: PDFRawStream, reach: Reach): PDFRawStream {
  if (stream.dict.get(NAMES.Subtype) === NAMES.Image) {
    return PDFRawStream.of(copy.target.obj({ Type: 'XObject', Subtype: 'Image', Width: 1, Height: 1, ColorSpace: 'DeviceGray', BitsPerComponent: 8 }), new Uint8Array(1));
  }
  if (isContentStream(stream, reach)) return PDFRawStream.of(streamDict(copy, stream.dict, reach), endContent(copy, decodeContent(copy, stream)));
  const dict = copyDict(copy, stream.dict, reach);
  return PDFRawStream.of(dict, stream.getContents());
}

function copyValue(copy: Copy, value: PDFObject, reach: Reach): PDFObject {
  if (value instanceof PDFRef) return copyRef(copy, value, reach);
  if (value instanceof PDFRawStream) return copyStream(copy, value, reach);
  if (value instanceof PDFDict) return copyDict(copy, value, reach);
  if (value instanceof PDFArray) return copy.target.obj(value.asArray().map((element) => copyValue(copy, element, 'plain')));
  return value;
}

function drainQueue(copy: Copy): void {
  for (let next = copy.queue.pop(); next !== undefined; next = copy.queue.pop()) {
    const found = copy.source.lookup(next.from);
    copy.target.assign(next.to, found === undefined ? copy.target.obj(null) : copyValue(copy, found, next.reach));
  }
}

function formatPushes(): string {
  return `q ${'q '.repeat(PROBE_PUSHES)}/${PROBE_FORM_NAME} Do ${'Q '.repeat(PROBE_PUSHES + 1)}`;
}

// The probe of every page of document (the skeleton, or a rewrite's
// original), with the caller's objects copied as pdf.js will need them.
export async function buildStampProbe(document: PDFDocument): Promise<StampProbe> {
  const probe = await PDFDocument.create({ updateMetadata: false });
  const sentinel = createNonce();
  const marker = createNonce();
  const copy: Copy = { source: document.context, target: probe.context, refs: new Map(), queue: [], ending: encodeText(`\n${String(sentinel)} w\n`), decoded: 0 };
  for (const page of document.getPages()) {
    const { view } = readPageFrame(page);
    const resources = page.node.getInheritableAttribute(NAMES.Resources);
    const formDict = probe.context.obj({ Type: 'XObject', Subtype: 'Form', BBox: [view.x, view.y, view.x + view.width, view.y + view.height], Matrix: [1, 0, 0, 1, 0, 0] });
    formDict.set(NAMES.Resources, resources === undefined ? probe.context.obj({}) : copyValue(copy, resources, 'plain'));
    const content = readDecodedContent(document.context, page);
    copy.decoded += content.length;
    const form = probe.context.register(PDFRawStream.of(formDict, endContent(copy, content)));
    const probePage = probe.addPage([view.width, view.height]);
    probePage.node.set(NAMES.Resources, probe.context.obj({ XObject: { [PROBE_FORM_NAME]: form } }));
    const marked = `q ${PROBE_MARKER_MATRIX.join(' ')} cm ${String(marker)} w Q`;
    probePage.node.set(PDFName.of('Contents'), probe.context.register(probe.context.stream(`${formatPushes()}\n${marked}\n`)));
    probePage.node.set(PDFName.of('MediaBox'), probe.context.obj([view.x, view.y, view.x + view.width, view.y + view.height]));
  }
  drainQueue(copy);
  if (copy.decoded > MAX_PROBE_CONTENT_BYTES) refuseProbe();
  return { document: probe, sentinel, marker };
}
