// Bounds the work pdfjs does on a PDF's text (verify-06, V6-2). The
// inflate guard caps bytes, but text extraction costs time per string it
// shows and per byte it parses, and a form XObject drawn many times is
// interpreted each time. So each page is charged the decoded bytes and
// the string operands of its content streams, plus, for every Do of a
// form, the form's own charge, and each Type3 font's glyph procedures
// once (pdfjs caches fonts). A page or document over a cap is refused
// before pdfjs runs. Caps and timings: plan 0002, Deviations, unit 2b.
import { decodePDFRawStream, PDFArray, PDFDict, PDFName, PDFRawStream, type PDFContext, type PDFDocument, type PDFObject } from 'pdf-lib';
import { createParamError } from '@/errors/app-error';

type Charge = { readonly bytes: number; readonly strings: number };

// A dense 30-page contract with every glyph its own string is about 5,600
// strings and 0.25 MB a page, 170,000 strings and 7.5 MB in all. A string
// costs pdfjs and the layout about 3 microseconds; bytes that show no
// text, such as vector drawing, about 35 ms a MB.
const PAGE_CAP: Charge = { bytes: 4 * 1024 * 1024, strings: 60_000 };
const DOCUMENT_CAP: Charge = { bytes: 16 * 1024 * 1024, strings: 300_000 };
const DECODE_SLICE = 64 * 1024;
// "/Name Do": a name token, whitespace, then the operator.
const DO_PATTERN = /\/([^\s/[\]()<>{}%]+)\s+Do(?=[\s/[\]()<>{}%]|$)/gu;
const OPEN_PARENTHESIS = 0x28;
const LESS_THAN = 0x3c;

const OVER_CAP = Symbol('content-over-cap');

type Decoded = Charge & { readonly text: string };

type Walk = {
  readonly context: PDFContext;
  readonly decoded: Map<PDFRawStream, Decoded>;
  // By stream, then by the resources it was drawn with: a form without
  // its own resources can name different forms for different callers.
  readonly charged: Map<PDFRawStream, Map<PDFDict | undefined, Charge>>;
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
function countStrings(chunk: Uint8Array | Uint8ClampedArray, previous: number): number {
  let strings = 0;
  for (let index = 0; index < chunk.length; index += 1) {
    const byte = chunk[index];
    const before = index === 0 ? previous : chunk[index - 1];
    const isHexString = byte === LESS_THAN && before !== LESS_THAN && chunk[index + 1] !== LESS_THAN;
    if (byte === OPEN_PARENTHESIS || isHexString) strings += 1;
  }
  return strings;
}

// A stream's decoded bytes, read in slices so a stream past the page cap
// stops being decoded there. Latin-1 text, for finding Do operators.
function decodeStream(walk: Walk, stream: PDFRawStream): Decoded {
  const known = walk.decoded.get(stream);
  if (known !== undefined) return known;
  const decoder = decodePDFRawStream(stream);
  const latin1 = new TextDecoder('latin1');
  let charge = NO_CHARGE;
  let text = '';
  let previous = 0;
  for (let chunk = decoder.getBytes(DECODE_SLICE); chunk.length > 0; chunk = decoder.getBytes(DECODE_SLICE)) {
    charge = addCharge(charge, { bytes: chunk.length, strings: countStrings(chunk, previous) }, PAGE_CAP);
    previous = chunk[chunk.length - 1] ?? 0;
    text += latin1.decode(chunk, { stream: true });
  }
  const decoded = { ...charge, text };
  walk.decoded.set(stream, decoded);
  return decoded;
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

// The charge of each form a stream draws, once per Do.
function chargeDrawnForms(walk: Walk, text: string, resources: PDFDict | undefined): Charge {
  const xObjects = lookupDict(walk.context, resources?.get(PDFName.of('XObject')));
  let charge = NO_CHARGE;
  for (const match of text.matchAll(DO_PATTERN)) {
    const form = lookupStream(walk.context, xObjects?.get(PDFName.of(match[1] ?? '')));
    if (form !== undefined && isForm(form)) charge = addCharge(charge, chargeStream(walk, form, resources), PAGE_CAP);
  }
  return charge;
}

// What interpreting a stream costs: its own bytes and strings plus the
// charge of each form it draws. Forms inherit the caller's resources when
// they have none of their own.
function chargeStream(walk: Walk, stream: PDFRawStream, inherited: PDFDict | undefined): Charge {
  const resources = lookupDict(walk.context, stream.dict.get(PDFName.of('Resources'))) ?? inherited;
  const known = walk.charged.get(stream)?.get(resources);
  if (known !== undefined) return known;
  if (walk.open.has(stream)) overCap();
  walk.open.add(stream);
  collectType3Fonts(walk, resources);
  const decoded = decodeStream(walk, stream);
  const charge = addCharge(decoded, chargeDrawnForms(walk, decoded.text, resources), PAGE_CAP);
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
  const walk: Walk = { context: document.context, decoded: new Map(), charged: new Map(), open: new Set(), fonts: new Set() };
  let total = NO_CHARGE;
  for (const page of document.getPages()) {
    const resources = page.node.Resources();
    collectType3Fonts(walk, resources);
    let pageCharge = NO_CHARGE;
    for (const stream of listContentStreams(walk.context, page.node.get(PDFName.of('Contents')))) {
      pageCharge = addCharge(pageCharge, chargeStream(walk, stream, resources), PAGE_CAP);
    }
    total = addCharge(total, pageCharge, DOCUMENT_CAP);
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
