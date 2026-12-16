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
import { createResourceMerger, mergePatternResources, MAX_PATTERN_DEPTH, type ResourceMerger } from '@/pdf-worker/merge-pattern-resources';

// text: the bytes of the string operands, decoded (verify-09, Follow-up).
// operators: at most how many operators pdf.js reads (scanContent), which
// only the stamp probe caps (check-stamp-order.ts).
type Charge = { readonly bytes: number; readonly strings: number; readonly text: number; readonly operators: number };

// A dense 30-page contract with every glyph its own string is about 5,600
// strings and 0.25 MB a page, 170,000 strings and 7.5 MB in all. A string
// costs pdfjs and the layout about 3 microseconds; bytes that show no
// text, such as vector drawing, about 35 ms a MB.
// pdfjs and the layout also keep memory per glyph shown, about 26 bytes a
// byte of string: 16 MB of strings on 4 pages peaked 455 to 540 MB above
// baseline. The most string bytes we found in a real file are 7,535 on a
// page and 215,000 in all (matplotlib, 30 pages of 60 lines).
const PAGE_CAP: Charge = { bytes: 4 * 1024 * 1024, strings: 60_000, text: 256 * 1024, operators: Number.POSITIVE_INFINITY };
const DOCUMENT_CAP: Charge = { bytes: 16 * 1024 * 1024, strings: 300_000, text: 1024 * 1024, operators: Number.POSITIVE_INFINITY };
// Type3 glyph procedures in all, once each, with the forms they draw:
// pdfjs builds an operator list for each glyph of a font it loads, about
// 16 bytes a byte of procedure, so three 3.9 MB procedures peaked 215 to
// 275 MB above baseline. matplotlib's Type3 fonts for 30 pages of text in
// six faces and math total 0.26 MB.
export const MAX_TYPE3_PROCEDURE_BYTES = 2 * 1024 * 1024;
const TYPE3_CAP: Charge = { ...DOCUMENT_CAP, bytes: MAX_TYPE3_PROCEDURE_BYTES };
// Each Do also costs pdfjs a lookup and a state save even for an empty
// form, so it counts as one string on top of what it draws, and as the
// operators pdf.js adds around a form (its begin and end, a group's).
const DRAW_CHARGE: Charge = { bytes: 0, strings: 1, text: 0, operators: 4 };
// Every operator of ISO 32000-1, Annex A: a run of regular bytes that is
// one of these is one operator. A run that is a number, or true, false or
// null, is none; any other run is charged one operator a byte, since
// pdfjs splits a run such as "QQQ" or "1Q" into several.
const OPERATOR_NAMES: ReadonlySet<string> = new Set([
  'b', 'B', 'b*', 'B*', 'BDC', 'BI', 'BMC', 'BT', 'BX', 'c', 'cm', 'CS', 'cs', 'd', 'd0', 'd1', 'Do', 'DP', 'EI', 'EMC', 'ET', 'EX', 'f', 'F', 'f*', 'G', 'g',
  'gs', 'h', 'i', 'ID', 'j', 'J', 'K', 'k', 'l', 'm', 'M', 'MP', 'n', 'q', 'Q', 're', 'RG', 'rg', 'ri', 's', 'S', 'SC', 'sc', 'SCN', 'scn', 'sh', 'T*', 'Tc',
  'Td', 'TD', 'Tf', 'Tj', 'TJ', 'TL', 'Tm', 'Tr', 'Ts', 'Tw', 'Tz', 'v', 'w', 'W', 'W*', 'y', "'", '"',
]);
const NO_OPERATOR_WORDS: ReadonlySet<string> = new Set(['true', 'false', 'null']);
const NUMBER_RUN = /^[0-9+\-.]+$/u;
const OPEN_PARENTHESIS = 0x28;
type BytePair = readonly [number, number];
const DO_OPERATOR: BytePair = [0x44, 0x6f];
const BEGIN_INLINE_IMAGE: BytePair = [0x42, 0x49];

export const MAX_PAGE_CONTENT_BYTES = PAGE_CAP.bytes;

const OVER_CAP = Symbol('content-over-cap');

// The page cap's bytes, and the operators of the whole document, for a
// reader that keeps more per byte than text extraction does
// (check-stamp-order.ts). heldOperators caps the operators of the
// largest page together with those of every Type 3 glyph procedure,
// counted twice: such a reader keeps glyph lists for the whole document,
// in two copies, while it reads each page.
export type ContentCaps = { readonly pageBytes: number; readonly operators: number; readonly heldOperators: number };

type Walk = {
  readonly context: PDFContext;
  readonly decoded: Map<PDFRawStream, Uint8Array>;
  // By stream, then by the resources it was drawn with: a form without
  // its own resources reaches different forms for different callers.
  readonly charged: Map<PDFRawStream, Map<PDFDict | undefined, Charge>>;
  readonly largest: Map<PDFDict, Charge>;
  readonly open: Set<PDFRawStream>;
  // Each by the resources it was named in: pdfjs runs a Type3 font's
  // glyphs with those when it has none of its own.
  readonly fonts: Map<PDFDict, Set<PDFDict>>;
  // A tiling cell's resources merged over its selector's, as pdf.js
  // builds them (merge-pattern-resources.ts).
  readonly merger: ResourceMerger;
  // How many cells deep the stream being charged is.
  cellDepth: number;
  readonly pageCap: Charge;
  readonly documentCap: Charge;
};

const NO_CHARGE: Charge = { bytes: 0, strings: 0, text: 0, operators: 0 };

function overCap(): never {
  // eslint-disable-next-line @typescript-eslint/only-throw-error -- a private sentinel, caught by buildAnalysisCopy
  throw OVER_CAP;
}

function addCharge(charge: Charge, more: Charge, cap: Charge): Charge {
  const sum = { bytes: charge.bytes + more.bytes, strings: charge.strings + more.strings, text: charge.text + more.text, operators: charge.operators + more.operators };
  if (sum.bytes > cap.bytes || sum.strings > cap.strings || sum.text > cap.text || sum.operators > cap.operators) overCap();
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
// The same goes for operators: from the first inline image on, every
// byte may be one.
function scanContent(content: Uint8Array): { readonly strings: number; readonly draws: number; readonly text: number; readonly operators: number } {
  let strings = 0;
  for (let index = content.indexOf(OPEN_PARENTHESIS); index !== -1; index = content.indexOf(OPEN_PARENTHESIS, index + 1)) strings += 1;
  let draws = 0;
  let text = 0;
  let operators = 0;
  for (let index = skipWhitespace(content, 0); index < content.length;) {
    const token = readContentToken(content, index);
    if (token.kind === 'hex_string') strings += 1;
    text += readStringBytes(token);
    if (token.kind === 'regular' && countPairs(content, token, BEGIN_INLINE_IMAGE) > 0) {
      const rest = { start: token.start, end: content.length };
      return { strings, text, draws: draws + countPairs(content, rest, DO_OPERATOR), operators: operators + rest.end - rest.start };
    }
    if (token.kind === 'regular') {
      draws += countPairs(content, token, DO_OPERATOR);
      operators += countOperators(content, token);
    }
    index = skipWhitespace(content, token.end);
  }
  return { strings, draws, text, operators };
}

// At most how many operators pdfjs reads in one run of regular bytes.
function countOperators(content: Uint8Array, token: ContentToken): number {
  const length = token.end - token.start;
  // No operator is longer than three bytes, no number worth reading
  // longer than a few dozen; a long run is charged by its length.
  if (length > 32) return length;
  const word = String.fromCharCode(...content.subarray(token.start, token.end));
  if (NUMBER_RUN.test(word) || NO_OPERATOR_WORDS.has(word)) return 0;
  return OPERATOR_NAMES.has(word) ? 1 : length;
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

function addFound<T>(found: Map<T, Set<PDFDict>>, value: T, resources: PDFDict): void {
  found.set(value, (found.get(value) ?? new Set<PDFDict>()).add(resources));
}

// A font with glyph procedures: a Type3 font, or a Type0 font whose
// descendant is one, which pdfjs runs with the Type0 font's /CharProcs.
function addType3Font(walk: Walk, value: PDFObject | undefined, resources: PDFDict): void {
  const font = lookupDict(walk.context, value);
  if (font !== undefined && lookupDict(walk.context, font.get(PDFName.of('CharProcs'))) !== undefined) addFound(walk.fonts, font, resources);
}

function listStreams(walk: Walk, resources: PDFDict, category: string): PDFRawStream[] {
  return (lookupDict(walk.context, resources.get(PDFName.of(category)))?.entries() ?? []).flatMap(([, value]) => lookupStream(walk.context, value) ?? []);
}

function ownResources(walk: Walk, stream: PDFRawStream): PDFDict | undefined {
  return lookupDict(walk.context, stream.dict.get(PDFName.of('Resources')));
}

// Type3 fonts named in a resource dictionary, directly or as the /Font of
// a graphics state, each recorded once.
function collectType3Fonts(walk: Walk, resources: PDFDict | undefined): void {
  if (resources === undefined) return;
  const fonts = lookupDict(walk.context, resources.get(PDFName.of('Font')))?.entries() ?? [];
  for (const [, value] of fonts) addType3Font(walk, value, resources);
  const states = lookupDict(walk.context, resources.get(PDFName.of('ExtGState')))?.entries() ?? [];
  for (const [, value] of states) {
    const font = walk.context.lookup(lookupDict(walk.context, value)?.get(PDFName.of('Font')));
    if (font instanceof PDFArray) addType3Font(walk, font.get(0), resources);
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
    largest = maxCharge(largest, chargeStream(walk, form, resources));
  }
  walk.largest.set(resources, largest);
  return largest;
}

// Whether content may select a pattern: scn or SCN anywhere, in strings
// and comments too, which can only overcharge.
function selectsPattern(content: Uint8Array): boolean {
  for (let index = content.indexOf(0x6e, 2); index !== -1; index = content.indexOf(0x6e, index + 1)) {
    const [first, second] = [content[index - 2], content[index - 1]];
    if ((first === 0x73 && second === 0x63) || (first === 0x53 && second === 0x43)) return true;
  }
  return false;
}

// pdf.js builds a cell's operator list in every operator list whose
// content selects it, once there (LocalTilingPatternCache), with the
// cell's resources merged over that content's; nested cells inside that
// build. So a cell is charged inside the charge of each stream that may
// select it, and a form's draws multiply it as they multiply the form
// (verify-27, V27-3). A cell selected inside its own build is skipped,
// as pdf.js skips it (a circular reference).
function chargeCells(walk: Walk, resources: PDFDict | undefined): Charge {
  if (resources === undefined) return NO_CHARGE;
  let charge = NO_CHARGE;
  for (const cell of listStreams(walk, resources, 'Pattern')) {
    if (walk.open.has(cell)) continue;
    if (walk.cellDepth >= MAX_PATTERN_DEPTH) overCap();
    walk.cellDepth += 1;
    const merged = mergePatternResources(walk.merger, ownResources(walk, cell), resources);
    charge = addCharge(charge, chargeStreamWith(walk, cell, merged), walk.pageCap);
    walk.cellDepth -= 1;
  }
  return charge;
}

// Content's own bytes and strings, plus for each Do the largest form in
// reach, and the cells it may select.
function chargeContent(walk: Walk, content: Uint8Array, resources: PDFDict | undefined): Charge {
  const { strings, draws, text, operators } = scanContent(content);
  const counted = addCharge(NO_CHARGE, { bytes: content.length, strings, text, operators }, walk.pageCap);
  const own = selectsPattern(content) ? addCharge(counted, chargeCells(walk, resources), walk.pageCap) : counted;
  if (draws === 0) return own;
  const perDraw = addCharge(DRAW_CHARGE, chargeLargestForm(walk, resources), walk.pageCap);
  const drawn = { bytes: perDraw.bytes * draws, strings: perDraw.strings * draws, text: perDraw.text * draws, operators: perDraw.operators * draws };
  return addCharge(own, drawn, walk.pageCap);
}

// What interpreting a form or glyph procedure costs. Forms inherit the
// caller's resources when they have none of their own. A stream reached
// again while it is being charged could draw itself, which pdfjs would
// stop at, so it is refused.
function chargeStream(walk: Walk, stream: PDFRawStream, inherited: PDFDict | undefined): Charge {
  return chargeStreamWith(walk, stream, lookupDict(walk.context, stream.dict.get(PDFName.of('Resources'))) ?? inherited);
}

function chargeStreamWith(walk: Walk, stream: PDFRawStream, resources: PDFDict | undefined): Charge {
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

function maxCharge(first: Charge, second: Charge): Charge {
  return {
    bytes: Math.max(first.bytes, second.bytes), strings: Math.max(first.strings, second.strings), text: Math.max(first.text, second.text),
    operators: Math.max(first.operators, second.operators),
  };
}

// A glyph procedure of a font without resources, run with each set the
// font was found with: the most any of them costs.
function chargeInContexts(walk: Walk, stream: PDFRawStream, contexts: ReadonlySet<PDFDict>): Charge {
  let charge = chargeStream(walk, stream, undefined);
  for (const resources of contexts) charge = maxCharge(charge, chargeStream(walk, stream, resources));
  return charge;
}

// Glyph procedures of every Type3 font met on the way, once each, with
// the cells they select, against the document cap and the cap on
// procedures.
function chargeType3Fonts(walk: Walk, total: Charge): { readonly charge: Charge; readonly procedures: Charge } {
  let charge = total;
  let procedures = NO_CHARGE;
  const cap = { ...TYPE3_CAP, operators: walk.documentCap.operators };
  for (const [font, contexts] of walk.fonts) {
    const charProcs = lookupDict(walk.context, font.get(PDFName.of('CharProcs')));
    const own = lookupDict(walk.context, font.get(PDFName.of('Resources')));
    for (const [, value] of charProcs?.entries() ?? []) {
      const procedure = lookupStream(walk.context, value);
      if (procedure === undefined) continue;
      const procedureCharge = own === undefined ? chargeInContexts(walk, procedure, contexts) : chargeStreamWith(walk, procedure, own);
      procedures = addCharge(procedures, procedureCharge, cap);
      charge = addCharge(charge, procedureCharge, walk.documentCap);
    }
  }
  return { charge, procedures };
}

function runCharge(document: PDFDocument, caps: ContentCaps | undefined): { readonly charge: Charge; readonly walk: Walk } {
  const pageCap = { ...PAGE_CAP, bytes: Math.min(caps?.pageBytes ?? PAGE_CAP.bytes, PAGE_CAP.bytes), operators: caps?.operators ?? PAGE_CAP.operators };
  const documentCap = { ...DOCUMENT_CAP, operators: pageCap.operators };
  const walk: Walk = {
    context: document.context, decoded: new Map(), charged: new Map(), largest: new Map(), open: new Set(), fonts: new Map(),
    merger: createResourceMerger(document.context), cellDepth: 0, pageCap, documentCap,
  };
  let total = NO_CHARGE;
  let largestPage = 0;
  for (const page of document.getPages()) {
    const resources = page.node.Resources();
    collectType3Fonts(walk, resources);
    const streams = listContentStreams(walk.context, page.node.get(PDFName.of('Contents')));
    const content = joinBytes(streams.map((stream) => decodeStream(walk, stream)), true);
    const pageCharge = chargeContent(walk, content, resources);
    total = addCharge(total, pageCharge, documentCap);
    largestPage = Math.max(largestPage, pageCharge.operators);
  }
  const { charge, procedures } = chargeType3Fonts(walk, total);
  if (largestPage + 2 * procedures.operators > (caps?.heldOperators ?? Number.POSITIVE_INFINITY)) overCap();
  return { charge, walk };
}

// Refuses (by throwing) a document whose text work passes a cap, any
// stream that cannot be decoded, or a form that draws itself: pdfjs would
// stop at either with stopAtErrors anyway. caps lower the page cap and
// cap operators and what is held at once, for a reader that keeps more
// per byte than text extraction does (check-stamp-order.ts).
export function chargeDocument(document: PDFDocument, caps?: ContentCaps): Charge {
  return runCharge(document, caps).charge;
}

// Whether a glyph procedure names a resource: every operator that reads
// one takes a name, and every name starts with a solidus.
function namesResources(walk: Walk, font: PDFDict): boolean {
  const charProcs = lookupDict(walk.context, font.get(PDFName.of('CharProcs')));
  return (charProcs?.entries() ?? []).some(([, value]) => {
    const procedure = lookupStream(walk.context, value);
    return procedure !== undefined && decodeStream(walk, procedure).includes(0x2f);
  });
}

// pdf.js builds a Type 3 font's glyph lists once per document, with the
// font's /Resources or, lacking them, the resources of wherever it is
// first loaded (loadType3Data), and a viewer loads pages in the order a
// reader shows them (verify-27, V27-2). So a font without resources
// whose glyphs name any resource, found with two sets of resources (a
// tiling cell's merged set counts as its own), builds differently by
// reading order: no probe order checks them all. The other caches pdf.js
// 6.5.438 keeps for a document (colour spaces, images, functions) hold
// nothing that moves a graphics state, and forms and cells are built
// again in each operator list.
function hasContextBoundFont(walk: Walk): boolean {
  for (const [font, contexts] of walk.fonts) {
    if (contexts.size > 1 && lookupDict(walk.context, font.get(PDFName.of('Resources'))) === undefined && namesResources(walk, font)) return true;
  }
  return false;
}

// The stamp probe's charge (chargeDocument, with caps), and whether it
// has a Type 3 font whose glyphs depend on the page a viewer loads first.
export function chargeStampProbe(document: PDFDocument, caps: ContentCaps): { readonly contextBound: boolean } {
  return { contextBound: hasContextBoundFont(runCharge(document, caps).walk) };
}
