// Bounds the work pdfjs does on a PDF's text (verify-06, V6-2). The
// inflate guard caps bytes, but text extraction costs time per string it
// shows and per byte it parses, and a form XObject drawn many times is
// interpreted each time. So each page is charged the decoded bytes and
// the string operands of its content streams, plus, for every Do, the
// charge of the largest form its resources reach, and each Type3 font's
// glyph procedures once (pdfjs caches fonts). A page or document over a
// cap is refused before pdfjs runs. Caps and timings: plan 0002,
// Deviations, unit 2b.
//
// Draws are counted, not matched to names (verify-07, V7-1): a name can
// be spelled with #xx escapes, split from its Do by a comment, NUL or a
// stream boundary, so any match on the operand misses draws pdfjs makes.
// Every Do is charged as if it drew the costliest form in reach, which
// can only overcharge.
import { decodePDFRawStream, PDFArray, PDFDict, PDFName, PDFRawStream, type PDFContext, type PDFDocument, type PDFObject } from 'pdf-lib';
import { createParamError } from '@/errors/app-error';

type Charge = { readonly bytes: number; readonly strings: number };

// A dense 30-page contract with every glyph its own string is about 5,600
// strings and 0.25 MB a page, 170,000 strings and 7.5 MB in all. A string
// costs pdfjs and the layout about 3 microseconds; bytes that show no
// text, such as vector drawing, about 35 ms a MB.
const PAGE_CAP: Charge = { bytes: 4 * 1024 * 1024, strings: 60_000 };
const DOCUMENT_CAP: Charge = { bytes: 16 * 1024 * 1024, strings: 300_000 };
// Each Do also costs pdfjs a lookup and a state save even for an empty
// form, so it counts as one string on top of what it draws.
const DRAW_CHARGE: Charge = { bytes: 0, strings: 1 };
const DECODE_SLICE = 64 * 1024;
const LINE_FEED = 0x0a;
const CARRIAGE_RETURN = 0x0d;
const OPEN_PARENTHESIS = 0x28;
const CLOSE_PARENTHESIS = 0x29;
const SOLIDUS = 0x2f;
const PERCENT = 0x25;
const LESS_THAN = 0x3c;
const GREATER_THAN = 0x3e;
const BACKSLASH = 0x5c;
type BytePair = readonly [number, number];
const DO_OPERATOR: BytePair = [0x44, 0x6f];
const BEGIN_INLINE_IMAGE: BytePair = [0x42, 0x49];
// PDF's six whitespace bytes and ten delimiters (ISO 32000-1, 7.2.2);
// every other byte is regular. pdfjs lexes by the same table.
const WHITESPACE = [0x00, 0x09, LINE_FEED, 0x0c, CARRIAGE_RETURN, 0x20];
const DELIMITERS = [OPEN_PARENTHESIS, CLOSE_PARENTHESIS, LESS_THAN, GREATER_THAN, 0x5b, 0x5d, 0x7b, 0x7d, SOLIDUS, PERCENT];
const IS_REGULAR: readonly boolean[] = Array.from({ length: 256 }, (_, byte) => !WHITESPACE.includes(byte) && !DELIMITERS.includes(byte));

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
};

const NO_CHARGE: Charge = { bytes: 0, strings: 0 };

function overCap(): never {
  // eslint-disable-next-line @typescript-eslint/only-throw-error -- a private sentinel, caught by checkContentStreams
  throw OVER_CAP;
}

function addCharge(charge: Charge, more: Charge, cap: Charge): Charge {
  const sum = { bytes: charge.bytes + more.bytes, strings: charge.strings + more.strings };
  if (sum.bytes > cap.bytes || sum.strings > cap.strings) overCap();
  return sum;
}

// An upper bound on the string operands: every "(" and every "<" that is
// not half of a "<<" dictionary bracket. Parentheses inside a string and
// bytes of inline images only make it count more.
function countStrings(content: Uint8Array): number {
  let strings = 0;
  for (let index = 0; index < content.length; index += 1) {
    const byte = content[index];
    const isHexString = byte === LESS_THAN && content[index - 1] !== LESS_THAN && content[index + 1] !== LESS_THAN;
    if (byte === OPEN_PARENTHESIS || isHexString) strings += 1;
  }
  return strings;
}

function isRegular(byte: number | undefined): boolean {
  return byte !== undefined && IS_REGULAR[byte] === true;
}

// The index after a comment, at its line end.
function skipComment(content: Uint8Array, start: number): number {
  let index = start;
  while (index < content.length && content[index] !== LINE_FEED && content[index] !== CARRIAGE_RETURN) index += 1;
  return index;
}

// The index after a literal string: balanced parentheses, and a backslash
// takes the next byte with it. Unterminated, it runs to the end, as in
// pdfjs.
function skipLiteralString(content: Uint8Array, start: number): number {
  let depth = 1;
  let index = start + 1;
  for (; index < content.length && depth > 0; index += 1) {
    const byte = content[index];
    if (byte === BACKSLASH) index += 1;
    else if (byte === OPEN_PARENTHESIS) depth += 1;
    else if (byte === CLOSE_PARENTHESIS) depth -= 1;
  }
  return index;
}

// The index after a hex string, which pdfjs ends at the first ">".
function skipHexString(content: Uint8Array, start: number): number {
  const end = content.indexOf(GREATER_THAN, start + 1);
  return end === -1 ? content.length : end + 1;
}

function skipRegular(content: Uint8Array, start: number): number {
  let index = start;
  while (isRegular(content[index])) index += 1;
  return index;
}

function countPairs(content: Uint8Array, range: { readonly start: number; readonly end: number }, pair: BytePair): number {
  let pairs = 0;
  for (let index = range.start; index + 1 < range.end; index += 1) {
    if (content[index] === pair[0] && content[index + 1] === pair[1]) pairs += 1;
  }
  return pairs;
}

type Token = { readonly end: number; readonly draws: number; readonly inlineImage: boolean };

// One token from start. pdfjs ends a command early once it is a known
// operator and the next byte would not extend it, so "qDo" and "DoDo"
// draw: every "Do" inside a run of regular bytes counts. An inline image
// ("BI", also inside a run) holds binary data that pdfjs skips by its own
// heuristics, which this does not follow.
function readToken(content: Uint8Array, start: number): Token {
  const byte = content[start];
  if (isRegular(byte)) {
    const end = skipRegular(content, start);
    const range = { start, end };
    return { end, draws: countPairs(content, range, DO_OPERATOR), inlineImage: countPairs(content, range, BEGIN_INLINE_IMAGE) > 0 };
  }
  if (byte === PERCENT) return { end: skipComment(content, start), draws: 0, inlineImage: false };
  if (byte === OPEN_PARENTHESIS) return { end: skipLiteralString(content, start), draws: 0, inlineImage: false };
  if (byte === SOLIDUS) return { end: skipRegular(content, start + 1), draws: 0, inlineImage: false };
  const isHexString = byte === LESS_THAN && content[start + 1] !== LESS_THAN;
  return { end: isHexString ? skipHexString(content, start) : start + 1, draws: 0, inlineImage: false };
}

// The Do operators in content. From the first inline image on, every
// "Do" counts, inside strings and comments too, so image data cannot
// hide a draw by opening a string or comment this tokenizer would see.
function countDraws(content: Uint8Array): number {
  let draws = 0;
  for (let index = 0; index < content.length;) {
    const token = readToken(content, index);
    if (token.inlineImage) return draws + countPairs(content, { start: index, end: content.length }, DO_OPERATOR);
    draws += token.draws;
    index = token.end;
  }
  return draws;
}

// A stream's decoded bytes, read in slices so a stream past the page cap
// stops being decoded there.
function decodeStream(walk: Walk, stream: PDFRawStream): Uint8Array {
  const known = walk.decoded.get(stream);
  if (known !== undefined) return known;
  const decoder = decodePDFRawStream(stream);
  const chunks: Uint8Array[] = [];
  let length = 0;
  for (let chunk = decoder.getBytes(DECODE_SLICE); chunk.length > 0; chunk = decoder.getBytes(DECODE_SLICE)) {
    length += chunk.length;
    if (length > PAGE_CAP.bytes) overCap();
    chunks.push(new Uint8Array(chunk));
  }
  const decoded = joinBytes(chunks, false);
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

function isForm(stream: PDFRawStream): boolean {
  return stream.dict.get(PDFName.of('Subtype')) === PDFName.of('Form');
}

// Type3 fonts named in a resource dictionary, each recorded once.
function collectType3Fonts(walk: Walk, resources: PDFDict | undefined): void {
  const fonts = lookupDict(walk.context, resources?.get(PDFName.of('Font')));
  for (const [, value] of fonts?.entries() ?? []) {
    const font = lookupDict(walk.context, value);
    if (font?.get(PDFName.of('Subtype')) === PDFName.of('Type3')) walk.fonts.add(font);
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
    if (form === undefined || !isForm(form)) continue;
    const charge = chargeStream(walk, form, resources);
    largest = { bytes: Math.max(largest.bytes, charge.bytes), strings: Math.max(largest.strings, charge.strings) };
  }
  walk.largest.set(resources, largest);
  return largest;
}

// Content's own bytes and strings, plus for each Do the largest form in
// reach.
function chargeContent(walk: Walk, content: Uint8Array, resources: PDFDict | undefined): Charge {
  const own = addCharge(NO_CHARGE, { bytes: content.length, strings: countStrings(content) }, PAGE_CAP);
  const draws = countDraws(content);
  if (draws === 0) return own;
  const perDraw = addCharge(DRAW_CHARGE, chargeLargestForm(walk, resources), PAGE_CAP);
  return addCharge(own, { bytes: perDraw.bytes * draws, strings: perDraw.strings * draws }, PAGE_CAP);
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

// Glyph procedures of every Type3 font met on the way, once each.
function chargeType3Fonts(walk: Walk, total: Charge): Charge {
  let charge = total;
  for (const font of walk.fonts) {
    const procedures = lookupDict(walk.context, font.get(PDFName.of('CharProcs')));
    const resources = lookupDict(walk.context, font.get(PDFName.of('Resources')));
    for (const [, value] of procedures?.entries() ?? []) {
      const procedure = lookupStream(walk.context, value);
      if (procedure !== undefined) charge = addCharge(charge, chargeStream(walk, procedure, resources), DOCUMENT_CAP);
    }
  }
  return charge;
}

function chargeDocument(document: PDFDocument): Charge {
  const walk: Walk = { context: document.context, decoded: new Map(), charged: new Map(), largest: new Map(), open: new Set(), fonts: new Set() };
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

// Refuses a document whose text work passes a cap with pdf_unprocessable.
// So does any stream that cannot be decoded, or a form that draws itself:
// pdfjs would stop at either with stopAtErrors anyway.
export function checkContentStreams(document: PDFDocument, param: string): void {
  try {
    chargeDocument(document);
  } catch {
    throw createParamError('ERR_PDF_UNPROCESSABLE', param);
  }
}
