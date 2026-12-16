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
import { decodePDFRawStream, PDFArray, PDFBool, PDFDict, PDFDocument, PDFHexString, PDFName, PDFNull, PDFNumber, PDFRawStream, PDFRef, PDFString, type PDFContext, type PDFObject } from 'pdf-lib';
import { createParamError } from '@/errors/app-error';
import { canonicalizeContent, CANONICAL_UNBOUNDED } from '@/files/canonicalize-content';
import { LINE_FEED } from '@/files/read-content-token';
import { chargeDocument, MAX_PAGE_CONTENT_BYTES } from '@/files/measure-content-streams';

// What readPDFLayout (and unit 3's operator list pass) may be given: only
// this module builds one.
export type AnalysisCopy = { readonly kind: 'analysis_copy'; readonly bytes: Uint8Array; readonly pageCount: number };

// All the content decoded to build the copy, forms nobody draws included.
const MAX_DECODED_TOTAL_BYTES = 32 * 1024 * 1024;
const DECODE_SLICE = 64 * 1024;
const STRIPPED_KEYS: ReadonlySet<PDFName> = new Set([PDFName.of('Resources'), PDFName.of('CharProcs')]);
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
  readonly fonts: Map<PDFDict, PDFRef>;
  readonly forms: Map<PDFRawStream, PDFRef>;
  readonly decoded: { total: number };
};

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

function copyDictionary(copy: Copy, dict: PDFDict): PDFDict {
  const copied = copy.target.obj({});
  for (const [key, value] of dict.entries()) if (!STRIPPED_KEYS.has(key)) copied.set(key, copyValue(copy, value));
  return copied;
}

// A direct object as pdf-lib sees it. Strings become hex strings, which
// end at the first ">" for every reader; objects pdf-lib could not parse
// become null.
function copyDirect(copy: Copy, value: PDFObject | undefined): PDFObject {
  if (value instanceof PDFDict) return copyDictionary(copy, value);
  if (value instanceof PDFArray) return copy.target.obj(value.asArray().map((element) => copyValue(copy, element)));
  if (value instanceof PDFRawStream) return PDFRawStream.of(copyDictionary(copy, value.dict), value.contents);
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

// A stream's decoded bytes, read in slices so neither one stream nor the
// document can pass its cap.
function decodeContent(copy: Copy, stream: PDFRawStream): Uint8Array {
  const decoder = decodePDFRawStream(stream);
  const chunks: Uint8Array[] = [];
  let length = 0;
  for (let chunk = decoder.getBytes(DECODE_SLICE); chunk.length > 0; chunk = decoder.getBytes(DECODE_SLICE)) {
    length += chunk.length;
    copy.decoded.total += chunk.length;
    if (length > MAX_PAGE_CONTENT_BYTES || copy.decoded.total > MAX_DECODED_TOTAL_BYTES) unbounded();
    chunks.push(new Uint8Array(chunk));
  }
  return joinParts(chunks, false);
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
    const copied = copyDictionary(copy, font);
    if (copy.source.lookup(font.get(NAMES.Subtype)) !== NAMES.Type3) return copied;
    copied.set(NAMES.Subtype, NAMES.Type3);
    const procedures = copy.target.obj({});
    for (const [name, procedure] of lookupDict(copy.source, font.get(NAMES.CharProcs))?.entries() ?? []) {
      const stream = copy.source.lookup(procedure);
      if (stream instanceof PDFRawStream) procedures.set(name, registerContent(copy, decodeContent(copy, stream)));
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

function copyEntries(copy: Copy, dict: PDFDict | undefined, copyEntry: (value: PDFObject) => PDFObject): PDFDict {
  const copied = copy.target.obj({});
  for (const [name, value] of dict?.entries() ?? []) copied.set(name, copyEntry(value));
  return copied;
}

function copyResources(copy: Copy, resources: PDFDict): PDFRef {
  return registerLater(copy, { map: copy.resources, key: resources }, () => copy.target.obj({
    Font: copyEntries(copy, lookupDict(copy.source, resources.get(NAMES.Font)), (value) => copyFont(copy, value)),
    XObject: copyEntries(copy, lookupDict(copy.source, resources.get(NAMES.XObject)), (value) => copyXObject(copy, value)),
    ExtGState: copyEntries(copy, lookupDict(copy.source, resources.get(NAMES.ExtGState)), (value) => copyGraphicsState(copy, value)),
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

// The analysis copy of a document pdf-lib has parsed, its content caps
// checked. pdf_unprocessable when a cap is passed, a stream cannot be
// decoded or bounded, or the copy cannot be written.
export async function buildAnalysisCopy(document: PDFDocument, param: string): Promise<AnalysisCopy> {
  try {
    const target = await PDFDocument.create({ updateMetadata: false });
    const copy: Copy = {
      source: document.context, target: target.context, refs: new Map(), resources: new Map(), fonts: new Map(), forms: new Map(), decoded: { total: 0 },
    };
    copyPages(copy, document, target);
    const bytes = await target.save({ useObjectStreams: false, addDefaultPage: false, updateFieldAppearances: false });
    // Measured on a parse of the bytes pdfjs will get, not on the objects
    // they were written from.
    const written = await PDFDocument.load(bytes, { updateMetadata: false });
    chargeDocument(written);
    return { kind: 'analysis_copy', bytes, pageCount: written.getPageCount() };
  } catch {
    throw createParamError('ERR_PDF_UNPROCESSABLE', param);
  }
}
