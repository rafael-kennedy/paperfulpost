// How many graphics states a page's content may pop beyond its own pushes
// (plan 0002, Revision: streaming upload and incremental stamping,
// Security analysis, item 4). The tail draws the content inside a form
// XObject, which ends every other state it leaves open in every viewer we
// test. pdf.js is the exception for this one: it closes the q a form
// leaves open, but sends each surplus Q to its canvas, where it pops the
// states saved outside the form. So the tail pushes this many states
// before the form, all holding the page's own state.
//
// The count may come out high, never low, against pdf.js's lexer: a Q it
// could read is counted wherever it might read one, a q only where it
// certainly reads one.
// - Every Q byte outside strings, names and comments is a pop: pdf.js
//   splits "QQQ" or "1Q" into commands, since no operator but Q holds it.
// - Inside inline image data, where pdf.js may end the image at another
//   place than we do (verify-24, V24-1), every Q byte is a pop.
// - A q counts only as a whole word, outside arrays and dictionaries
//   (pdf.js reads an operator there as a value, not a command), and only
//   before the first inline image, after which our reading and pdf.js's
//   may differ.
// - A surplus Q in a form, a Type 3 glyph or a soft mask group the page
//   draws pops through the page's states too, at any depth it is drawn.
//   Rather than follow each Do, every such stream's own surplus is added
//   to every page's: more than any one chain of nested forms can pop.
// The full rewrite (stamp-pdf.ts) draws the caller's page in a form too,
// and pushes the same states before it.
import { PDFArray, PDFDict, PDFName, PDFRawStream, type PDFDocument, type PDFObject } from 'pdf-lib';
import { decodeStreamBounded } from '@/pdf-worker/decode-stream-bounded';
import { MAX_PAGE_CONTENT_BYTES } from '@/pdf-worker/measure-content-streams';
import { readDecodedContent } from '@/pdf-worker/read-form-content';
import { readContentToken, skipWhitespace, type ContentToken } from '@/pdf-worker/read-content-token';

const RESTORE_BYTE = 0x51;
const SAVE_BYTE = 0x71;

function isWord(content: Uint8Array, token: ContentToken, word: string): boolean {
  if (token.end - token.start !== word.length) return false;
  for (let index = 0; index < word.length; index += 1) if (content[token.start + index] !== word.charCodeAt(index)) return false;
  return true;
}

function countRestoreBytes(content: Uint8Array, start: number, end: number): number {
  let count = 0;
  for (let at = content.indexOf(RESTORE_BYTE, start); at !== -1 && at < end; at = content.indexOf(RESTORE_BYTE, at + 1)) count += 1;
  return count;
}

function isSeparator(byte: number | undefined): boolean {
  return byte === undefined || byte === 0x20 || byte === 0x0a || byte === 0x0d || byte === 0x09 || byte === 0x0c || byte === 0x00;
}

// The index after an inline image's EI, from its ID: the first EI with a
// separator on each side, or the end.
function skipInlineImage(content: Uint8Array, start: number): number {
  for (let at = content.indexOf(0x45, start); at !== -1; at = content.indexOf(0x45, at + 1)) {
    if (content[at + 1] === 0x49 && isSeparator(content[at - 1]) && isSeparator(content[at + 2])) return at + 2;
  }
  return content.length;
}

// Open arrays and dictionaries, as pdf.js's parser nests them: inside an
// array only "]" closes, inside a dictionary only ">>".
type Count = { depth: number; lowest: number; imageSeen: boolean; readonly nesting: string[] };

function trackNesting(count: Count, content: Uint8Array, token: ContentToken): void {
  const open = count.nesting.at(-1);
  if (isWord(content, token, '[') || isWord(content, token, '<<')) count.nesting.push(isWord(content, token, '[') ? ']' : '>>');
  else if (open !== undefined && isWord(content, token, open)) count.nesting.pop();
}

function countRegular(count: Count, content: Uint8Array, token: ContentToken): void {
  if (isWord(content, token, 'BI')) count.imageSeen = true;
  if (content[token.start] === SAVE_BYTE && isWord(content, token, 'q') && count.nesting.length === 0 && !count.imageSeen) count.depth += 1;
  else count.depth -= countRestoreBytes(content, token.start, token.end);
  count.lowest = Math.min(count.lowest, count.depth);
}

function countSurplusRestores(content: Uint8Array): number {
  const count: Count = { depth: 0, lowest: 0, imageSeen: false, nesting: [] };
  for (let index = skipWhitespace(content, 0); index < content.length; index = skipWhitespace(content, index)) {
    const token = readContentToken(content, index);
    index = Math.max(token.end, index + 1);
    if (token.kind === 'bracket') trackNesting(count, content, token);
    if (token.kind !== 'regular') continue;
    if (isWord(content, token, 'ID')) {
      const end = skipInlineImage(content, index);
      count.imageSeen = true;
      count.depth -= countRestoreBytes(content, index, end);
      count.lowest = Math.min(count.lowest, count.depth);
      index = end;
      continue;
    }
    countRegular(count, content, token);
  }
  return -count.lowest;
}

const MAX_SCAN_DEPTH = 8;

// Type 3 glyph procedures: the values of every /CharProcs map, wherever a
// font dict sits (indirect, or direct in a resources dict).
function collectGlyphs(document: PDFDocument, value: PDFObject | undefined, at: { readonly glyphs: Set<PDFObject>; readonly depth: number }): void {
  if (at.depth > MAX_SCAN_DEPTH) return;
  if (value instanceof PDFArray) {
    for (const entry of value.asArray()) collectGlyphs(document, entry, { ...at, depth: at.depth + 1 });
    return;
  }
  if (!(value instanceof PDFDict)) return;
  const procedures = document.context.lookup(value.get(PDFName.of('CharProcs')));
  if (procedures instanceof PDFDict) for (const procedure of procedures.values()) at.glyphs.add(document.context.lookup(procedure) ?? procedure);
  for (const entry of value.values()) collectGlyphs(document, entry, { ...at, depth: at.depth + 1 });
}

// Every stream that runs in the page's graphics state stack: forms (soft
// mask groups among them) and Type 3 glyphs. pdf.js paints a tiling
// pattern's cell on a canvas of its own, and nothing else is content.
function listDrawnStreams(document: PDFDocument): PDFRawStream[] {
  const glyphs = new Set<PDFObject>();
  const forms: PDFRawStream[] = [];
  for (const [, object] of document.context.enumerateIndirectObjects()) {
    const dict = object instanceof PDFRawStream ? object.dict : object;
    if (object instanceof PDFRawStream && dict instanceof PDFDict && dict.get(PDFName.of('Subtype')) === PDFName.of('Form')) forms.push(object);
    collectGlyphs(document, dict, { glyphs, depth: 0 });
  }
  return [...forms, ...[...glyphs].filter((glyph) => glyph instanceof PDFRawStream)];
}

function countDrawnStreamsSurplus(document: PDFDocument): number {
  let total = 0;
  for (const stream of listDrawnStreams(document)) {
    try {
      total += countSurplusRestores(decodeStreamBounded(stream, MAX_PAGE_CONTENT_BYTES));
    } catch {
      // A stream no page draws, which analysis never decoded: counted as
      // past any limit.
      return Number.POSITIVE_INFINITY;
    }
  }
  return total;
}

// Each page's surplus: its own content's, plus every drawn stream's.
export function countPageSurplus(document: PDFDocument): number[] {
  const drawn = countDrawnStreamsSurplus(document);
  return document.getPages().map((page) => countSurplusRestores(readDecodedContent(document.context, page)) + drawn);
}
