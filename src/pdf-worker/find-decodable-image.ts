// Whether content has an inline image that pdf.js 6.5.438 may decode in
// the stamp probe (plan 0002, Revision: streaming upload and incremental
// stamping, Security analysis, item 4; verify-31, V31-1). The probe opens
// pdf.js with maxImageSize 0, so buildPaintImageXObject drops an image
// before reading its data when width times height is above 0. Two ways
// past that check remain, and both decode the caller's bytes at a size
// nothing charges:
// - a width or height that is negative, or so small that the product
//   is 0: an image mask then asks createMask for 0 bytes, which reads
//   the whole stream through every filter (a 4 KB progressive JPEG
//   allocated 490 MB, 300 KB of Flate 300 MB), and a JPX image takes
//   its size from the codestream instead;
// - a reference, which pdf.js resolves in the probe's own objects.
// So an inline image dictionary is accepted only if every /W, /Width,
// /H and /Height is a plain number of at least 1 and it holds no
// reference. One that names an image codec (DCT, JPX, JBIG2) is refused
// as well, which can only refuse more: with those rules pdf.js never
// reaches the codec, and the codec is where a small upload grows most.
//
// pdf.js finds an inline image's end by heuristics this does not follow
// (scan-content.ts), so from the first BI on every "BI" byte pair is
// read as a dictionary pdf.js could parse there. Most such pairs inside
// image data or text are followed by a token that is not a name, which
// pdf.js would refuse as a key (FormatError, ending the stream), and are
// let go; a dictionary this cannot follow token by token is refused.
import { decodeNameBytes, readContentToken, skipWhitespace, type ContentToken } from '@/pdf-worker/read-content-token';

// Image codecs, by every name pdf.js's makeFilter takes for them.
const CODEC_FILTERS: ReadonlySet<string> = new Set(['DCT', 'DCTDecode', 'JPX', 'JPXDecode', 'JBIG2Decode']);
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
  const name = decodeNameBytes(reader.content, { start: token.start + 1, end: token.end });
  if (CODEC_FILTERS.has(name)) refuseImage();
  return name;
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

function readValue(reader: Reader, key: string): void {
  // pdf.js stops at the end of the content: no data follows.
  const token = nextToken(reader);
  if (token === undefined) return;
  if (DIMENSION_KEYS.has(key)) {
    const text = token.kind === 'regular' ? readText(reader, token) : '';
    if (!DIMENSION.test(text) || Number(text) < 1) refuseImage();
    return;
  }
  const opening = token.kind === 'bracket' ? readText(reader, token) : '';
  if (BRACKET_PAIRS.has(opening)) skipNested(reader, opening);
  else checkPlain(reader, token);
}

// The dictionary after a BI at start, as pdf.js's makeInlineImage reads
// it: name keys and values up to ID. Returns normally when pdf.js would
// decode nothing there.
function checkDictionary(reader: Reader, start: number): void {
  reader.index = start;
  for (let entries = 0; ; entries += 1) {
    const token = nextToken(reader);
    // The end of the content, or a dictionary pdf.js ends (ID, or an
    // operator run it splits after ID): what it read here is checked.
    if (token === undefined) return;
    if (token.kind === 'regular' && readText(reader, token).startsWith('ID')) return;
    if (token.kind !== 'name') {
      // A first key that is no name ends the stream in pdf.js; later, a
      // token this may have read out of step with pdf.js.
      if (entries === 0) return;
      refuseImage();
    }
    readValue(reader, readName(reader, token));
  }
}

// Whether content, from the first inline image at from on, may have an
// inline image pdf.js decodes.
export function findDecodableImage(content: Uint8Array, from: number): boolean {
  const reader: Reader = { content, index: from, budget: BUDGET_BASE + BUDGET_PER_BYTE * content.length };
  try {
    for (let index = content.indexOf(0x42, from); index !== -1 && index + 1 < content.length; index = content.indexOf(0x42, index + 1)) {
      if (content[index + 1] === 0x49) checkDictionary(reader, index + 2);
    }
    return false;
  } catch (error) {
    if (error === DECODABLE) return true;
    throw error;
  }
}
