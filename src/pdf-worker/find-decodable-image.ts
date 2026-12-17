// Whether content has an inline image that pdf.js 6.5.438 may decode in
// the stamp probe (plan 0002, Revision: streaming upload and incremental
// stamping, Security analysis, item 4; verify-31, V31-1; verify-32). The
// probe opens pdf.js with maxImageSize 0, so buildPaintImageXObject drops
// an image before reading its data unless width and height are non-zero
// numbers whose product is 0 or below. Two ways past that check remain,
// and both decode the caller's bytes at a size nothing charges:
// - a width or height that is negative, or so small that the product
//   is 0: an image mask then asks createMask for 0 bytes, which reads
//   the whole stream through every filter (a 4 KB progressive JPEG
//   allocated 490 MB, 300 KB of Flate 300 MB), and a JPX image takes
//   its size from the codestream instead;
// - a reference, which pdf.js resolves in the probe's own objects.
// So an inline image dictionary is accepted only if every /W, /Width,
// /H and /Height is a plain number of at least 1 and it holds no
// reference. Its filters do not matter: pdf.js never reaches them
// (verify-32, V32-1).
//
// Which "BI" pdf.js reads: from the first one (scan-content.ts finds it
// in step with pdf.js's lexer) this walks token by token, in step, and
// after each image's ID skips the data to where pdf.js's end finders
// resume (find-inline-image-end.ts), so "BI" pairs inside image data are
// not read as dictionaries (verify-32, V32-2). Where it cannot stay in
// step (a "BI" inside a longer run of regular bytes, which pdf.js may
// split, an ID not followed by whitespace, a dictionary whose first key
// is no name, a lost end finder), it falls back from a place pdf.js
// cannot resume before: every "BI" byte pair after it is read as a
// dictionary pdf.js could parse there. Most such pairs are followed by a
// token that is not a name, which pdf.js would refuse as a key
// (FormatError, ending the stream), and are let go; a dictionary this
// cannot follow token by token is refused, in step or not.
import { findInlineImageEnd, type InlineImageEnd } from '@/pdf-worker/find-inline-image-end';
import { decodeNameBytes, isWhitespaceByte, readContentToken, skipWhitespace, type ContentToken } from '@/pdf-worker/read-content-token';

const DIMENSION_KEYS: ReadonlySet<string> = new Set(['W', 'Width', 'H', 'Height']);
const NUMBER = /^-?(?:\d+\.?\d*|\.\d+)$/u;
const DIMENSION = /^\d+(?:\.\d*)?$/u;
const WORDS: ReadonlySet<string> = new Set(['true', 'false', 'null']);
const BRACKET_PAIRS: ReadonlyMap<string, string> = new Map([['[', ']'], ['<<', '>>']]);
// Bytes read in all for one stream's candidates, past which the stream
// is refused: a real dictionary is a few dozen tokens.
const BUDGET_PER_BYTE = 4;
const BUDGET_BASE = 64 * 1024;

const DECODABLE = Symbol('decodable');

type Reader = { readonly content: Uint8Array; index: number; budget: number };

function refuseImage(): never {
  // eslint-disable-next-line @typescript-eslint/only-throw-error -- a private sentinel, caught by findDecodableImage
  throw DECODABLE;
}

function readText(reader: Reader, token: ContentToken): string {
  return String.fromCharCode(...reader.content.subarray(token.start, Math.min(token.end, token.start + 64)));
}

// The next token that is not a comment (pdf.js's lexer skips them), or
// undefined at the end of the content.
function nextToken(reader: Reader): ContentToken | undefined {
  for (;;) {
    reader.index = skipWhitespace(reader.content, reader.index);
    if (reader.index >= reader.content.length) return undefined;
    const token = readContentToken(reader.content, reader.index);
    reader.budget -= token.end - reader.index;
    if (reader.budget < 0) refuseImage();
    reader.index = token.end;
    if (token.kind !== 'comment') return token;
  }
}

function readName(reader: Reader, token: ContentToken): string {
  return decodeNameBytes(reader.content, { start: token.start + 1, end: token.end });
}

// A plain value: a name, a string, a number or a word. Anything else
// (R, BI, ID, an operator) is a value pdf.js may read otherwise.
function checkPlain(reader: Reader, token: ContentToken): void {
  if (token.kind === 'name') readName(reader, token);
  else if (token.kind === 'regular') {
    const text = readText(reader, token);
    if (!NUMBER.test(text) && !WORDS.has(text)) refuseImage();
  } else if (token.kind !== 'literal_string' && token.kind !== 'hex_string') refuseImage();
}

// An array or dictionary, to its matching bracket.
function skipNested(reader: Reader, opening: string): void {
  const closings = [BRACKET_PAIRS.get(opening)];
  while (closings.length > 0) {
    const token = nextToken(reader) ?? refuseImage();
    const text = token.kind === 'bracket' ? readText(reader, token) : '';
    const closing = BRACKET_PAIRS.get(text);
    if (closing !== undefined) closings.push(closing);
    else if (token.kind === 'bracket') {
      if (closings.pop() !== text) refuseImage();
    } else checkPlain(reader, token);
  }
}

// The keys makeInlineImage reads the filter from, as dict.get("F",
// "Filter"): F if it holds anything, else Filter.
const FILTER_KEYS: ReadonlySet<string> = new Set(['F', 'Filter']);
// Per filter key, the last value's filter name: a name, or the first
// element of an array when that is a name; null for anything else.
type Filters = Map<string, string | null>;

function readFilterName(reader: Reader, token: ContentToken): string | null {
  if (token.kind === 'name') return readName(reader, token);
  if (token.kind !== 'bracket' || readText(reader, token) !== '[') return null;
  const { index, budget } = reader;
  const first = nextToken(reader);
  Object.assign(reader, { index, budget });
  return first?.kind === 'name' ? readName(reader, first) : null;
}

function readValue(reader: Reader, key: string, filters: Filters): void {
  // pdf.js stops at the end of the content: no data follows.
  const token = nextToken(reader);
  if (token === undefined) return;
  if (DIMENSION_KEYS.has(key)) {
    const text = token.kind === 'regular' ? readText(reader, token) : '';
    if (!DIMENSION.test(text) || Number(text) < 1) refuseImage();
    return;
  }
  if (FILTER_KEYS.has(key)) filters.set(key, readFilterName(reader, token));
  const opening = token.kind === 'bracket' ? readText(reader, token) : '';
  if (BRACKET_PAIRS.has(opening)) skipNested(reader, opening);
  else checkPlain(reader, token);
}

// How a dictionary ended: at the end of the content, at a first key that
// is no name (pdf.js throws FormatError there), or at a token starting
// with ID, with the filter pdf.js would read.
type DictionaryEnd = { readonly kind: 'end' } | { readonly kind: 'not_a_key' } | { readonly kind: 'id'; readonly token: ContentToken; readonly filter: string | undefined };

// The dictionary after a BI at start, as pdf.js's makeInlineImage reads
// it: name keys and values up to ID. Returns when pdf.js would decode
// nothing there.
function checkDictionary(reader: Reader, start: number): DictionaryEnd {
  reader.index = start;
  const filters: Filters = new Map();
  for (let entries = 0; ; entries += 1) {
    const token = nextToken(reader);
    // The end of the content, or a dictionary pdf.js ends (ID, or an
    // operator run it splits after ID): what it read here is checked.
    if (token === undefined) return { kind: 'end' };
    if (token.kind === 'regular' && readText(reader, token).startsWith('ID')) {
      return { kind: 'id', token, filter: (filters.has('F') ? filters.get('F') : filters.get('Filter')) ?? undefined };
    }
    if (token.kind !== 'name') {
      // A first key that is no name ends the stream in pdf.js; later, a
      // token this may have read out of step with pdf.js.
      if (entries === 0) return { kind: 'not_a_key' };
      refuseImage();
    }
    readValue(reader, readName(reader, token), filters);
  }
}

// After an in-step BI token ending at start: where pdf.js resumes after
// the image. pdf.js's lexer read one byte after "ID" and resumes with it
// as its current byte, so only whitespace there keeps the two in step.
function followImage(reader: Reader, start: number): InlineImageEnd {
  const { content } = reader;
  const end = checkDictionary(reader, start);
  if (end.kind === 'end') return { inStep: true, at: content.length };
  if (end.kind === 'not_a_key') return { inStep: false, at: start };
  const { token, filter } = end;
  if (token.end - token.start !== 2 || token.end >= content.length) return { inStep: false, at: token.end };
  if (!isWhitespaceByte(content[token.end])) return { inStep: false, at: token.end };
  return findInlineImageEnd({ content, start: token.end + 1, filter }, reader);
}

function isBeginImage(content: Uint8Array, token: ContentToken): boolean {
  return token.end - token.start === 2 && content[token.start] === 0x42 && content[token.start + 1] === 0x49;
}

function hasBeginImagePair(content: Uint8Array, token: ContentToken): boolean {
  for (let index = token.start; index + 1 < token.end; index += 1) {
    if (content[index] === 0x42 && content[index + 1] === 0x49) return true;
  }
  return false;
}

// Token by token from a token boundary where this and pdf.js's lexer are
// in step (their string, comment, name and hex string boundaries agree;
// pdf.js may split a run of regular bytes, which matters only for BI).
// Returns where step is lost, or undefined at the end of the content.
function followInStep(reader: Reader, from: number): number | undefined {
  reader.index = from;
  for (;;) {
    const token = nextToken(reader);
    if (token === undefined) return undefined;
    if (token.kind !== 'regular' || !hasBeginImagePair(reader.content, token)) continue;
    if (!isBeginImage(reader.content, token)) return token.start;
    const resume = followImage(reader, token.end);
    if (!resume.inStep) return resume.at;
    reader.index = resume.at;
  }
}

// Out of step: every "BI" byte pair from `from` on, as a dictionary
// pdf.js could parse there.
function checkEveryPair(reader: Reader, from: number): void {
  const { content } = reader;
  for (let index = content.indexOf(0x42, from); index !== -1 && index + 1 < content.length; index = content.indexOf(0x42, index + 1)) {
    if (content[index + 1] === 0x49) checkDictionary(reader, index + 2);
  }
}

// Whether content, from the first inline image at from on (a token that
// starts in step with pdf.js), may have an inline image pdf.js decodes.
export function findDecodableImage(content: Uint8Array, from: number): boolean {
  const reader: Reader = { content, index: from, budget: BUDGET_BASE + BUDGET_PER_BYTE * content.length };
  try {
    const lost = followInStep(reader, from);
    if (lost !== undefined) checkEveryPair(reader, lost);
    return false;
  } catch (error) {
    if (error === DECODABLE) return true;
    throw error;
  }
}
