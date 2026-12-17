// The analysis copy (verify-08): the only bytes pdfjs ever reads. Each
// round of review found another place where pdf-lib, our lexer and pdfjs
// read a caller's PDF differently (a comment, NUL, a #xx escape, a split
// /Contents array, "<<", an object number defined twice), and each let
// uncounted work reach pdfjs. So we no longer give pdfjs the caller's
// file. pdf-lib parses it once; from its view we write a new PDF that
// holds only what text extraction needs: the pages with their MediaBox,
// CropBox and /Rotate, their resources, and every content stream pdfjs
// could interpret (page contents, form XObjects, Type3 glyph procedures)
// re-serialized from our tokens (canonicalize-content.ts). The caps are
// measured on a parse of this copy's bytes, and pdfjs parses these bytes. pdf-lib writes every
// object once, without object streams, so the two readers cannot pick
// different objects, and pdfjs reads the content tokens we counted.
//
// Everything else is copied as pdf-lib sees it, except keys that could
// make pdfjs interpret a stream we did not re-serialize: /Resources and
// /CharProcs are dropped from copied objects, resource dictionaries keep
// only /Font, /XObject and the /Font of /ExtGState entries, and an
// XObject that is not a form becomes an empty stub of the same subtype.
// Text extraction reads none of what is dropped.
//
// Since verify-09 the same holds for font data: pdfjs may only see data we
// have rewritten and charged. Font programs (/FontFile, /FontFile2,
// /FontFile3) and /CIDToGIDMap are dropped: pdfjs validated every CFF
// charstring, at a cost exponential in subroutine depth, and text
// extraction takes widths from /Widths or /W and text from the encoding
// and /ToUnicode. CMaps are rewritten by rewrite-cmap.ts, and they and
// the widths in /W and /W2 are charged as mapped codes against one
// document cap. Every other stream kept is decoded here under a cap and
// written unfiltered, so pdfjs inflates nothing we did not count. What
// we have not modelled is left to the Worker's CPU and memory limits:
// the request then fails with a 5xx, and nothing is stored or charged.
import { PDFArray, PDFBool, PDFDict, PDFDocument, PDFHexString, PDFName, PDFNull, PDFNumber, PDFRawStream, PDFRef, PDFString, type PDFContext, type PDFObject } from 'pdf-lib';
import { createParamError } from '@/errors/app-error';
import { canonicalizeContent, CANONICAL_UNBOUNDED } from '@/pdf-worker/canonicalize-content';
import { LINE_FEED } from '@/pdf-worker/read-content-token';
import { decodeStreamBounded } from '@/pdf-worker/decode-stream-bounded';
import { chargeDocument, MAX_PAGE_CONTENT_BYTES, MAX_TYPE3_PROCEDURE_BYTES } from '@/pdf-worker/measure-content-streams';
import { rewriteCMap, type CodeBudget } from '@/pdf-worker/rewrite-cmap';

// What readPDFLayout (and unit 3's operator list pass) may be given: only
// this module builds one.
export type AnalysisCopy = { readonly kind: 'analysis_copy'; readonly bytes: Uint8Array; readonly pageCount: number };

// All the content decoded to build the copy, forms nobody draws included:
// the document cap on content (verify-09, V9-4). The copy is written
// uncompressed, so this bounds its content streams too.
const MAX_DECODED_CONTENT_BYTES = 16 * 1024 * 1024;
// Every other stream kept (CMaps and font data pdfjs does not interpret),
// decoded and written unfiltered (verify-09, V9-3).
const MAX_DATA_STREAM_BYTES = 2 * 1024 * 1024;
const MAX_DATA_TOTAL_BYTES = 4 * 1024 * 1024;
// Codes mapped by /W, /W2 and CMaps in the document (verify-09, V9-1).
// pdfjs makes a map entry for each. A fully embedded CJK font, every glyph
// in its ToUnicode and /W, is 24,000 to 115,000 (plan 0002, Deviations).
const MAX_MAPPED_CODES = 262_144;
// Entries of /Font, /XObject and /ExtGState maps copied in all, each map
// once (verify-28, V28-3: N forms sharing one map of M names were copied
// as N x M entries, and 198 KB ran out of heap). The most found in a real
// file is a few hundred.
const MAX_COPIED_ENTRIES = 262_144;
const STRIPPED_KEYS: ReadonlySet<PDFName> = new Set(['Resources', 'CharProcs', 'FontFile', 'FontFile2', 'FontFile3', 'CIDToGIDMap'].map((key) => PDFName.of(key)));
// Kept streams are written decoded, so their filters go; /F names an
// external file pdfjs would not read anyway.
const STREAM_KEYS: ReadonlySet<PDFName> = new Set(['Length', 'Filter', 'DecodeParms', 'F', 'FFilter', 'FDecodeParms', 'DL'].map((key) => PDFName.of(key)));
// pdfjs parses a stream under these keys as a CMap; pdf-lib's parse reads
// /UseCMap too.
const CMAP_KEYS: ReadonlySet<PDFName> = new Set(['ToUnicode', 'Encoding', 'UseCMap'].map((key) => PDFName.of(key)));
const WIDTH_KEYS: ReadonlySet<PDFName> = new Set(['W', 'W2'].map((key) => PDFName.of(key)));
const NAMES = {
  Font: PDFName.of('Font'), XObject: PDFName.of('XObject'), ExtGState: PDFName.of('ExtGState'), Subtype: PDFName.of('Subtype'),
  Type: PDFName.of('Type'), Form: PDFName.of('Form'), Image: PDFName.of('Image'), Type3: PDFName.of('Type3'),
  Resources: PDFName.of('Resources'), CharProcs: PDFName.of('CharProcs'), Contents: PDFName.of('Contents'),
} as const;

type Copy = {
  readonly source: PDFContext;
  readonly target: PDFContext;
  readonly refs: Map<PDFRef, PDFRef>;
  readonly resources: Map<PDFDict, PDFRef>;
  // Each resource map, by category: copied once, then named by reference.
  readonly maps: Record<MapCategory, Map<PDFDict, PDFRef>>;
  entries: number;
  readonly fonts: Map<PDFDict, PDFRef>;
  readonly forms: Map<PDFRawStream, PDFRef>;
  readonly cmaps: Map<PDFRawStream, { readonly ref: PDFRef; readonly codes: number }>;
  readonly content: DecodeBudget;
  // Type3 glyph procedures, also charged as content: refused here, as
  // they are decoded, rather than only once the copy is measured.
  readonly procedures: DecodeBudget;
  readonly data: DecodeBudget;
  readonly codes: CodeBudget;
};

type MapCategory = 'Font' | 'XObject' | 'ExtGState';

type DecodeBudget = { used: number; readonly cap: number; readonly perStream: number };

function unbounded(): never {
  // eslint-disable-next-line @typescript-eslint/only-throw-error -- a private sentinel, caught by buildAnalysisCopy
  throw CANONICAL_UNBOUNDED;
}

function lookupDict(context: PDFContext, value: PDFObject | undefined): PDFDict | undefined {
  const found = value === undefined ? undefined : context.lookup(value);
  return found instanceof PDFDict ? found : undefined;
}

function toHex(bytes: Uint8Array): string {
  return Array.from(bytes, (byte) => byte.toString(16).padStart(2, '0')).join('');
}

function copyEntry(copy: Copy, key: PDFName, value: PDFObject): PDFObject {
  const stream = copy.source.lookup(value);
  if (CMAP_KEYS.has(key) && stream instanceof PDFRawStream) return copyCMap(copy, stream).ref;
  return copyValue(copy, value);
}

function copyDictionary(copy: Copy, dict: PDFDict, stripped: ReadonlySet<PDFName> = STRIPPED_KEYS): PDFDict {
  const copied = copy.target.obj({});
  for (const [key, value] of dict.entries()) if (!stripped.has(key) && !STRIPPED_KEYS.has(key)) copied.set(key, copyEntry(copy, key, value));
  return copied;
}

// A stream that is not content, written decoded, its bytes charged.
function copyDataStream(copy: Copy, stream: PDFRawStream): PDFRawStream {
  return PDFRawStream.of(copyDictionary(copy, stream.dict, STREAM_KEYS), decodeBounded([copy.data], stream));
}

// A direct object as pdf-lib sees it. Strings become hex strings, which
// end at the first ">" for every reader; objects pdf-lib could not parse
// become null.
function copyDirect(copy: Copy, value: PDFObject | undefined): PDFObject {
  if (value instanceof PDFDict) return copyDictionary(copy, value);
  if (value instanceof PDFArray) return copy.target.obj(value.asArray().map((element) => copyValue(copy, element)));
  if (value instanceof PDFRawStream) return copyDataStream(copy, value);
  if (value instanceof PDFString || value instanceof PDFHexString) return PDFHexString.of(toHex(value.asBytes()));
  if (value instanceof PDFName || value instanceof PDFNumber || value instanceof PDFBool) return value;
  return PDFNull;
}

function copyValue(copy: Copy, value: PDFObject): PDFObject {
  if (!(value instanceof PDFRef)) return copyDirect(copy, value);
  const known = copy.refs.get(value);
  if (known !== undefined) return known;
  const ref = copy.target.nextRef();
  copy.refs.set(value, ref);
  copy.target.assign(ref, copyDirect(copy, copy.source.lookup(value)));
  return ref;
}

// decodeStreamBounded, like pdf-lib, applies no predictor, so a stream
// with one would be written wrong; it is refused, as is a filter pdf-lib
// does not know (decodePDFRawStream throws).
function hasPredictor(stream: PDFRawStream): boolean {
  const parameters = stream.dict.lookup(PDFName.of('DecodeParms'));
  const list = parameters instanceof PDFArray ? parameters.asArray().map((element) => stream.dict.context.lookup(element)) : [parameters];
  return list.some((entry) => {
    const predictor = entry instanceof PDFDict ? entry.lookup(PDFName.of('Predictor')) : undefined;
    return predictor instanceof PDFNumber && predictor.asNumber() > 1;
  });
}

// A stream's decoded bytes (decode-stream-bounded.ts), so neither one
// stream nor the document can pass a cap of any budget given.
function decodeBounded(budgets: readonly DecodeBudget[], stream: PDFRawStream): Uint8Array {
  if (hasPredictor(stream)) unbounded();
  const cap = Math.min(...budgets.map((budget) => Math.min(budget.perStream, budget.cap - budget.used)));
  const decoded = decodeStreamBounded(stream, cap);
  for (const budget of budgets) budget.used += decoded.length;
  return decoded;
}

function decodeContent(copy: Copy, stream: PDFRawStream): Uint8Array {
  return decodeBounded([copy.content], stream);
}

// A CMap, rewritten from its decoded bytes into a new stream (see
// rewrite-cmap.ts) once, with the codes it maps. The codes are charged
// by chargeFontTables, for each font that uses it.
function copyCMap(copy: Copy, stream: PDFRawStream): { readonly ref: PDFRef; readonly codes: number } {
  const known = copy.cmaps.get(stream);
  if (known !== undefined) return known;
  const rewritten = rewriteCMap(decodeBounded([copy.data], stream), { codes: { used: 0, cap: copy.codes.cap }, data: copy.data });
  const copied = { ref: copy.target.register(PDFRawStream.of(copy.target.obj({}), rewritten.bytes)), codes: rewritten.codes };
  copy.cmaps.set(stream, copied);
  return copied;
}

function addCodes(copy: Copy, codes: number): void {
  copy.codes.used += Math.max(0, codes);
  if (copy.codes.used > copy.codes.cap) unbounded();
}

// The codes pdfjs gives a width (extractWidths): a range "first last
// value" covers last - first + 1 codes, an array one per element (/W2
// takes three elements a code, so this overcharges it). In /W a range
// has one value, in /W2 three.
function chargeWidths(copy: Copy, key: PDFName, value: PDFObject): void {
  const widths = copy.source.lookup(value);
  if (!(widths instanceof PDFArray)) return;
  const rangeValues = key === PDFName.of('W2') ? 3 : 1;
  const elements = widths.asArray().map((element) => copy.source.lookup(element));
  for (let index = 0; index + 1 < elements.length;) {
    const [first, last] = [elements[index], elements[index + 1]];
    if (last instanceof PDFArray) addCodes(copy, last.size());
    else if (first instanceof PDFNumber && last instanceof PDFNumber) addCodes(copy, Math.floor(last.asNumber()) - Math.ceil(first.asNumber()) + 1);
    index += last instanceof PDFArray ? 2 : 2 + rangeValues;
  }
}

// What loading a font costs pdfjs in map entries: the codes of the widths
// and CMaps in its dictionary and its descendant fonts. pdfjs builds these
// tables for each font dictionary it loads, so a CMap or descendant that
// many fonts share is charged for each of them.
function chargeFontTables(copy: Copy, font: PDFDict): void {
  const descendants = copy.source.lookup(font.get(PDFName.of('DescendantFonts')));
  const parts = [font, ...(descendants instanceof PDFArray ? descendants.asArray().map((element) => lookupDict(copy.source, element)) : [])];
  for (const dict of parts) {
    for (const [key, value] of dict?.entries() ?? []) {
      const stream = copy.source.lookup(value);
      if (WIDTH_KEYS.has(key)) chargeWidths(copy, key, value);
      if (CMAP_KEYS.has(key) && stream instanceof PDFRawStream) addCodes(copy, copyCMap(copy, stream).codes);
    }
  }
}

// pdfjs reads a page's /Contents array as one stream with a line feed
// after each part, so an operand and its operator may sit in two parts.
function joinParts(parts: readonly Uint8Array[], separate: boolean): Uint8Array {
  const separator = separate ? 1 : 0;
  const length = parts.reduce((sum, part) => sum + part.length + separator, 0);
  if (length > MAX_PAGE_CONTENT_BYTES) unbounded();
  const joined = new Uint8Array(length);
  let offset = 0;
  for (const part of parts) {
    joined.set(part, offset);
    offset += part.length + separator;
    if (separate) joined[offset - 1] = LINE_FEED;
  }
  return joined;
}

function registerContent(copy: Copy, content: Uint8Array): PDFRef {
  return copy.target.register(PDFRawStream.of(copy.target.obj({}), canonicalizeContent(content, MAX_PAGE_CONTENT_BYTES)));
}

// Fills a dictionary under a reference made first, so a cycle through it
// (a form whose resources name the form) ends at the reference.
function registerLater<K>(copy: Copy, memo: { readonly map: Map<K, PDFRef>; readonly key: K }, build: () => PDFObject): PDFRef {
  const known = memo.map.get(memo.key);
  if (known !== undefined) return known;
  const ref = copy.target.nextRef();
  memo.map.set(memo.key, ref);
  copy.target.assign(ref, build());
  return ref;
}

function copyForm(copy: Copy, form: PDFRawStream): PDFRef {
  return registerLater(copy, { map: copy.forms, key: form }, () => {
    const dict = copy.target.obj({ Type: 'XObject', Subtype: 'Form' });
    for (const key of ['BBox', 'Matrix']) {
      const value = form.dict.get(PDFName.of(key));
      if (value !== undefined) dict.set(PDFName.of(key), copyValue(copy, value));
    }
    const resources = lookupDict(copy.source, form.dict.get(NAMES.Resources));
    if (resources !== undefined) dict.set(NAMES.Resources, copyResources(copy, resources));
    return PDFRawStream.of(dict, canonicalizeContent(decodeContent(copy, form), MAX_PAGE_CONTENT_BYTES));
  });
}

// A form is re-serialized; anything else drawn by Do is a stub of the
// same subtype, which text extraction skips. A value that is not a stream
// is null, which pdfjs refuses, as it would the original.
function copyXObject(copy: Copy, value: PDFObject): PDFObject {
  const stream = copy.source.lookup(value);
  if (!(stream instanceof PDFRawStream)) return PDFNull;
  const subtype = copy.source.lookup(stream.dict.get(NAMES.Subtype));
  if (subtype === NAMES.Form) return copyForm(copy, stream);
  if (!(subtype instanceof PDFName)) return copy.target.register(PDFRawStream.of(copy.target.obj({ Type: 'XObject' }), new Uint8Array(0)));
  if (subtype !== NAMES.Image) return copy.target.register(PDFRawStream.of(copy.target.obj({ Type: 'XObject', Subtype: subtype }), new Uint8Array(0)));
  const image = copy.target.obj({ Type: 'XObject', Subtype: 'Image', Width: 1, Height: 1, BitsPerComponent: 8, ColorSpace: 'DeviceGray' });
  return copy.target.register(PDFRawStream.of(image, new Uint8Array(1)));
}

// A Type3 font keeps its glyph procedures, re-serialized, and always gets
// resources of its own, so pdfjs never runs them with the page's.
function copyFont(copy: Copy, value: PDFObject | undefined): PDFObject {
  const font = lookupDict(copy.source, value);
  if (font === undefined) return value === undefined ? PDFNull : copyValue(copy, value);
  return registerLater(copy, { map: copy.fonts, key: font }, () => {
    chargeFontTables(copy, font);
    const copied = copyDictionary(copy, font);
    if (copy.source.lookup(font.get(NAMES.Subtype)) !== NAMES.Type3) return copied;
    copied.set(NAMES.Subtype, NAMES.Type3);
    const procedures = copy.target.obj({});
    for (const [name, procedure] of lookupDict(copy.source, font.get(NAMES.CharProcs))?.entries() ?? []) {
      const stream = copy.source.lookup(procedure);
      if (stream instanceof PDFRawStream) procedures.set(name, registerContent(copy, decodeBounded([copy.content, copy.procedures], stream)));
    }
    copied.set(NAMES.CharProcs, procedures);
    const resources = lookupDict(copy.source, font.get(NAMES.Resources));
    copied.set(NAMES.Resources, resources === undefined ? copy.target.obj({}) : copyResources(copy, resources));
    return copied;
  });
}

// pdfjs's text extraction reads only the /Font of a graphics state.
function copyGraphicsState(copy: Copy, value: PDFObject): PDFDict {
  const copied = copy.target.obj({});
  const font = copy.source.lookup(lookupDict(copy.source, value)?.get(NAMES.Font));
  if (!(font instanceof PDFArray)) return copied;
  const [first, ...rest] = font.asArray();
  copied.set(NAMES.Font, copy.target.obj([copyFont(copy, first), ...rest.map((element) => copyValue(copy, element))]));
  return copied;
}

// A resource map, copied once per source map and category however many
// resources dicts share it, under a cap on entries copied in all.
function copyEntries(copy: Copy, at: { readonly resources: PDFDict; readonly category: MapCategory }, copyEntry: (value: PDFObject) => PDFObject): PDFObject {
  const dict = lookupDict(copy.source, at.resources.get(PDFName.of(at.category)));
  if (dict === undefined) return copy.target.obj({});
  return registerLater(copy, { map: copy.maps[at.category], key: dict }, () => {
    copy.entries += dict.entries().length;
    if (copy.entries > MAX_COPIED_ENTRIES) unbounded();
    const copied = copy.target.obj({});
    for (const [name, value] of dict.entries()) copied.set(name, copyEntry(value));
    return copied;
  });
}

function copyResources(copy: Copy, resources: PDFDict): PDFRef {
  return registerLater(copy, { map: copy.resources, key: resources }, () => copy.target.obj({
    Font: copyEntries(copy, { resources, category: 'Font' }, (value) => copyFont(copy, value)),
    XObject: copyEntries(copy, { resources, category: 'XObject' }, (value) => copyXObject(copy, value)),
    ExtGState: copyEntries(copy, { resources, category: 'ExtGState' }, (value) => copyGraphicsState(copy, value)),
  }));
}

function listContentStreams(context: PDFContext, contents: PDFObject | undefined): PDFRawStream[] {
  if (contents === undefined) return [];
  const resolved = context.lookup(contents);
  const references = resolved instanceof PDFArray ? resolved.asArray() : [contents];
  return references.flatMap((reference) => {
    const stream = context.lookup(reference);
    return stream instanceof PDFRawStream ? [stream] : [];
  });
}

function copyPages(copy: Copy, source: PDFDocument, target: PDFDocument): void {
  for (const page of source.getPages()) {
    const leaf = page.node;
    const copied = target.addPage().node;
    for (const key of ['MediaBox', 'CropBox', 'Rotate']) {
      const value = leaf.getInheritableAttribute(PDFName.of(key));
      if (value === undefined) copied.delete(PDFName.of(key));
      else copied.set(PDFName.of(key), copyValue(copy, value));
    }
    const resources = lookupDict(copy.source, leaf.getInheritableAttribute(NAMES.Resources));
    copied.set(NAMES.Resources, resources === undefined ? copy.target.obj({}) : copyResources(copy, resources));
    const parts = listContentStreams(copy.source, leaf.get(NAMES.Contents)).map((stream) => decodeContent(copy, stream));
    copied.set(NAMES.Contents, registerContent(copy, joinParts(parts, true)));
  }
}

// The copy's bytes. The copy's objects are dropped once written (they
// hold all its content), before the bytes are parsed again.
async function writeCopy(document: PDFDocument): Promise<Uint8Array> {
  const target = await PDFDocument.create({ updateMetadata: false });
  const copy: Copy = {
    source: document.context, target: target.context, refs: new Map(), resources: new Map(), fonts: new Map(), forms: new Map(), cmaps: new Map(),
    maps: { Font: new Map(), XObject: new Map(), ExtGState: new Map() }, entries: 0,
    content: { used: 0, cap: MAX_DECODED_CONTENT_BYTES, perStream: MAX_PAGE_CONTENT_BYTES },
    procedures: { used: 0, cap: MAX_TYPE3_PROCEDURE_BYTES, perStream: MAX_TYPE3_PROCEDURE_BYTES },
    data: { used: 0, cap: MAX_DATA_TOTAL_BYTES, perStream: MAX_DATA_STREAM_BYTES },
    codes: { used: 0, cap: MAX_MAPPED_CODES },
  };
  copyPages(copy, document, target);
  return target.save({ useObjectStreams: false, addDefaultPage: false, updateFieldAppearances: false });
}

// The analysis copy of a document pdf-lib has parsed, its content caps
// checked. pdf_unprocessable when a cap is passed, a stream cannot be
// decoded or bounded, or the copy cannot be written.
export async function buildAnalysisCopy(document: PDFDocument, param: string): Promise<AnalysisCopy> {
  try {
    const bytes = await writeCopy(document);
    // Measured on a parse of the bytes pdfjs will get, not on the objects
    // they were written from.
    const written = await PDFDocument.load(bytes, { updateMetadata: false });
    chargeDocument(written);
    return { kind: 'analysis_copy', bytes, pageCount: written.getPageCount() };
  } catch {
    throw createParamError('ERR_PDF_UNPROCESSABLE', param);
  }
}
