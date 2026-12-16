// Bounds the work pdfjs does on a PDF's text (verify-06, V6-2). The
// inflate guard caps bytes, but text extraction costs time per string it
// shows and per byte it parses, and a form XObject drawn many times is
// interpreted each time. So each page is charged the decoded bytes, the
// string operands and the string bytes of its content streams, plus, for
// every Do, the charge of the largest form its resources reach, and each
// Type3 font's glyph procedures once (pdfjs caches fonts). A page or document over a
// cap is refused before pdfjs runs. Caps and timings: plan 0002,
// Deviations, unit 2b.
//
// Draws are counted, not matched to names (verify-07, V7-1): a name can
// be spelled with #xx escapes, split from its Do by a comment, NUL or a
// stream boundary, so any match on the operand misses draws pdfjs makes.
// Every Do is charged as if it drew the costliest form in reach, which
// can only overcharge.
//
// Since verify-08 this runs on the analysis copy (build-analysis-copy.ts),
// the bytes pdfjs reads, not on the caller's file.
import { PDFArray, PDFDict, PDFName, PDFRawStream, type PDFContext, type PDFDocument, type PDFObject } from 'pdf-lib';
import { MAX_STRING_BYTES } from '@/pdf-worker/canonicalize-content';
import { decodeStreamBounded } from '@/pdf-worker/decode-stream-bounded';
import { LINE_FEED, readContentToken, skipWhitespace, type ContentToken } from '@/pdf-worker/read-content-token';

// text: the bytes of the string operands, decoded (verify-09, Follow-up).
type Charge = { readonly bytes: number; readonly strings: number; readonly text: number };

// A dense 30-page contract with every glyph its own string is about 5,600
// strings and 0.25 MB a page, 170,000 strings and 7.5 MB in all. A string
// costs pdfjs and the layout about 3 microseconds; bytes that show no
// text, such as vector drawing, about 35 ms a MB.
// pdfjs and the layout also keep memory per glyph shown, about 26 bytes a
// byte of string: 16 MB of strings on 4 pages peaked 455 to 540 MB above
// baseline. The most string bytes we found in a real file are 7,535 on a
// page and 215,000 in all (matplotlib, 30 pages of 60 lines).
const PAGE_CAP: Charge = { bytes: 4 * 1024 * 1024, strings: 60_000, text: 256 * 1024 };
const DOCUMENT_CAP: Charge = { bytes: 16 * 1024 * 1024, strings: 300_000, text: 1024 * 1024 };
// Type3 glyph procedures in all, once each, with the forms they draw:
// pdfjs builds an operator list for each glyph of a font it loads, about
// 16 bytes a byte of procedure, so three 3.9 MB procedures peaked 215 to
// 275 MB above baseline. matplotlib's Type3 fonts for 30 pages of text in
// six faces and math total 0.26 MB.
export const MAX_TYPE3_PROCEDURE_BYTES = 2 * 1024 * 1024;
const TYPE3_CAP: Charge = { ...DOCUMENT_CAP, bytes: MAX_TYPE3_PROCEDURE_BYTES };
// Each Do also costs pdfjs a lookup and a state save even for an empty
// form, so it counts as one string on top of what it draws.
const DRAW_CHARGE: Charge = { bytes: 0, strings: 1, text: 0 };
const OPEN_PARENTHESIS = 0x28;
type BytePair = readonly [number, number];
const DO_OPERATOR: BytePair = [0x44, 0x6f];
const BEGIN_INLINE_IMAGE: BytePair = [0x42, 0x49];

export const MAX_PAGE_CONTENT_BYTES = PAGE_CAP.bytes;

const OVER_CAP = Symbol('content-over-cap');

type Walk = {
  readonly context: PDFContext;
  readonly decoded: Map<PDFRawStream, Uint8Array>;
  // By stream, then by the resources it was drawn with: a form without
  // its own resources reaches different forms for different callers.
  readonly charged: Map<PDFRawStream, Map<PDFDict | undefined, Charge>>;
  readonly largest: Map<PDFDict, Charge>;
  readonly open: Set<PDFRawStream>;
  readonly fonts: Set<PDFDict>;
  readonly pageCap: Charge;
};

const NO_CHARGE: Charge = { bytes: 0, strings: 0, text: 0 };

function overCap(): never {
  // eslint-disable-next-line @typescript-eslint/only-throw-error -- a private sentinel, caught by buildAnalysisCopy
  throw OVER_CAP;
}

function addCharge(charge: Charge, more: Charge, cap: Charge): Charge {
  const sum = { bytes: charge.bytes + more.bytes, strings: charge.strings + more.strings, text: charge.text + more.text };
  if (sum.bytes > cap.bytes || sum.strings > cap.strings || sum.text > cap.text) overCap();
  return sum;
}

function countPairs(content: Uint8Array, range: { readonly start: number; readonly end: number }, pair: BytePair): number {
  let pairs = 0;
  for (let index = range.start; index + 1 < range.end; index += 1) {
    if (content[index] === pair[0] && content[index + 1] === pair[1]) pairs += 1;
  }
  return pairs;
}

// The string operands and Do operators in content. Strings are bounded
// above by every "(" byte plus every hex string. pdfjs ends a command
// early once it is a known operator and the next byte would not extend
// it, so "qDo" and "DoDo" draw: every "Do" inside a run of regular bytes
// counts. From the first inline image ("BI", also inside a run) on, every
// "Do" counts, inside strings and comments too, since image data is
// skipped by heuristics this does not follow. The analysis copy holds no
// inline images, but the rule costs nothing.
function scanContent(content: Uint8Array): { readonly strings: number; readonly draws: number; readonly text: number } {
  let strings = 0;
  for (let index = content.indexOf(OPEN_PARENTHESIS); index !== -1; index = content.indexOf(OPEN_PARENTHESIS, index + 1)) strings += 1;
  let draws = 0;
  let text = 0;
  for (let index = skipWhitespace(content, 0); index < content.length;) {
    const token = readContentToken(content, index);
    if (token.kind === 'hex_string') strings += 1;
    text += readStringBytes(token);
    if (token.kind === 'regular' && countPairs(content, token, BEGIN_INLINE_IMAGE) > 0) {
      return { strings, text, draws: draws + countPairs(content, { start: token.start, end: content.length }, DO_OPERATOR) };
    }
    if (token.kind === 'regular') draws += countPairs(content, token, DO_OPERATOR);
    index = skipWhitespace(content, token.end);
  }
  return { strings, draws, text };
}

// A string operand's bytes once decoded, as the copy writes it: a literal
// string's escapes count as two bytes, which can only overcharge. A
// string past MAX_STRING_BYTES is refused, as building the copy does.
function readStringBytes(token: ContentToken): number {
  const length = token.end - token.start - 2;
  if (token.kind !== 'literal_string' && token.kind !== 'hex_string') return 0;
  const bytes = token.kind === 'hex_string' ? Math.ceil(length / 2) : length;
  if (bytes > MAX_STRING_BYTES) overCap();
  return Math.max(0, bytes);
}

// A stream's decoded bytes; a stream past the page cap stops being
// decoded there (STREAM_REFUSED, which buildAnalysisCopy refuses like a
// cap). The copy's streams are unfiltered, but nothing here decodes a
// stream except through the bounded decoder.
function decodeStream(walk: Walk, stream: PDFRawStream): Uint8Array {
  const known = walk.decoded.get(stream);
  if (known !== undefined) return known;
  const decoded = decodeStreamBounded(stream, PAGE_CAP.bytes);
  walk.decoded.set(stream, decoded);
  return decoded;
}

// pdfjs reads a page's /Contents array as one stream with a line feed
// after each part, so an operand and its operator may sit in two parts.
function joinBytes(parts: readonly Uint8Array[], separate: boolean): Uint8Array {
  const separator = separate ? 1 : 0;
  const length = parts.reduce((sum, part) => sum + part.length + separator, 0);
  if (length > PAGE_CAP.bytes) overCap();
  const joined = new Uint8Array(length);
  let offset = 0;
  for (const part of parts) {
    joined.set(part, offset);
    offset += part.length + separator;
    if (separate) joined[offset - 1] = LINE_FEED;
  }
  return joined;
}

function lookupDict(context: PDFContext, value: PDFObject | undefined): PDFDict | undefined {
  const found = value === undefined ? undefined : context.lookup(value);
  return found instanceof PDFDict ? found : undefined;
}

function lookupStream(context: PDFContext, value: PDFObject | undefined): PDFRawStream | undefined {
  const found = value === undefined ? undefined : context.lookup(value);
  return found instanceof PDFRawStream ? found : undefined;
}

function isForm(context: PDFContext, stream: PDFRawStream): boolean {
  return context.lookup(stream.dict.get(PDFName.of('Subtype'))) === PDFName.of('Form');
}

function addType3Font(walk: Walk, value: PDFObject | undefined): void {
  const font = lookupDict(walk.context, value);
  if (font !== undefined && walk.context.lookup(font.get(PDFName.of('Subtype'))) === PDFName.of('Type3')) walk.fonts.add(font);
}

// Type3 fonts named in a resource dictionary, directly or as the /Font of
// a graphics state, each recorded once.
function collectType3Fonts(walk: Walk, resources: PDFDict | undefined): void {
  if (resources === undefined) return;
  const fonts = lookupDict(walk.context, resources.get(PDFName.of('Font')))?.entries() ?? [];
  for (const [, value] of fonts) addType3Font(walk, value);
  const states = lookupDict(walk.context, resources.get(PDFName.of('ExtGState')))?.entries() ?? [];
  for (const [, value] of states) {
    const font = walk.context.lookup(lookupDict(walk.context, value)?.get(PDFName.of('Font')));
    if (font instanceof PDFArray) addType3Font(walk, font.get(0));
  }
}

// The most any one Do can cost with these resources: the largest bytes
// and the largest strings of any form they name, each form charged with
// the forms it reaches in turn.
function chargeLargestForm(walk: Walk, resources: PDFDict | undefined): Charge {
  if (resources === undefined) return NO_CHARGE;
  const known = walk.largest.get(resources);
  if (known !== undefined) return known;
  const xObjects = lookupDict(walk.context, resources.get(PDFName.of('XObject')));
  let largest = NO_CHARGE;
  for (const [, value] of xObjects?.entries() ?? []) {
    const form = lookupStream(walk.context, value);
    if (form === undefined || !isForm(walk.context, form)) continue;
    const charge = chargeStream(walk, form, resources);
    largest = { bytes: Math.max(largest.bytes, charge.bytes), strings: Math.max(largest.strings, charge.strings), text: Math.max(largest.text, charge.text) };
  }
  walk.largest.set(resources, largest);
  return largest;
}

// Content's own bytes and strings, plus for each Do the largest form in
// reach.
function chargeContent(walk: Walk, content: Uint8Array, resources: PDFDict | undefined): Charge {
  const { strings, draws, text } = scanContent(content);
  const own = addCharge(NO_CHARGE, { bytes: content.length, strings, text }, walk.pageCap);
  if (draws === 0) return own;
  const perDraw = addCharge(DRAW_CHARGE, chargeLargestForm(walk, resources), walk.pageCap);
  return addCharge(own, { bytes: perDraw.bytes * draws, strings: perDraw.strings * draws, text: perDraw.text * draws }, walk.pageCap);
}

// What interpreting a form or glyph procedure costs. Forms inherit the
// caller's resources when they have none of their own. A stream reached
// again while it is being charged could draw itself, which pdfjs would
// stop at, so it is refused.
function chargeStream(walk: Walk, stream: PDFRawStream, inherited: PDFDict | undefined): Charge {
  const resources = lookupDict(walk.context, stream.dict.get(PDFName.of('Resources'))) ?? inherited;
  const known = walk.charged.get(stream)?.get(resources);
  if (known !== undefined) return known;
  if (walk.open.has(stream)) overCap();
  walk.open.add(stream);
  collectType3Fonts(walk, resources);
  const charge = chargeContent(walk, decodeStream(walk, stream), resources);
  walk.open.delete(stream);
  walk.charged.set(stream, (walk.charged.get(stream) ?? new Map<PDFDict | undefined, Charge>()).set(resources, charge));
  return charge;
}

function listContentStreams(context: PDFContext, contents: PDFObject | undefined): PDFRawStream[] {
  if (contents === undefined) return [];
  const resolved = context.lookup(contents);
  const references = resolved instanceof PDFArray ? resolved.asArray() : [contents];
  return references.flatMap((reference) => lookupStream(context, reference) ?? []);
}

// Glyph procedures of every Type3 font met on the way, once each, against
// the document cap and the cap on procedures.
function chargeType3Fonts(walk: Walk, total: Charge): Charge {
  let charge = total;
  let procedures = NO_CHARGE;
  for (const font of walk.fonts) {
    const charProcs = lookupDict(walk.context, font.get(PDFName.of('CharProcs')));
    const resources = lookupDict(walk.context, font.get(PDFName.of('Resources')));
    for (const [, value] of charProcs?.entries() ?? []) {
      const procedure = lookupStream(walk.context, value);
      if (procedure === undefined) continue;
      const procedureCharge = chargeStream(walk, procedure, resources);
      procedures = addCharge(procedures, procedureCharge, TYPE3_CAP);
      charge = addCharge(charge, procedureCharge, DOCUMENT_CAP);
    }
  }
  return charge;
}

// Refuses (by throwing) a document whose text work passes a cap, any
// stream that cannot be decoded, or a form that draws itself: pdfjs would
// stop at either with stopAtErrors anyway. pageBytes lowers the page cap
// for a reader that keeps more per byte than text extraction does
// (check-stamp-order.ts).
export function chargeDocument(document: PDFDocument, pageBytes = PAGE_CAP.bytes): Charge {
  const pageCap = { ...PAGE_CAP, bytes: Math.min(pageBytes, PAGE_CAP.bytes) };
  const walk: Walk = { context: document.context, decoded: new Map(), charged: new Map(), largest: new Map(), open: new Set(), fonts: new Set(), pageCap };
  let total = NO_CHARGE;
  for (const page of document.getPages()) {
    const resources = page.node.Resources();
    collectType3Fonts(walk, resources);
    const streams = listContentStreams(walk.context, page.node.get(PDFName.of('Contents')));
    const content = joinBytes(streams.map((stream) => decodeStream(walk, stream)), true);
    total = addCharge(total, chargeContent(walk, content, resources), DOCUMENT_CAP);
  }
  return chargeType3Fonts(walk, total);
}
