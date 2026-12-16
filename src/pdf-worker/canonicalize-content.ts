// A content stream re-serialized from the tokens our lexer reads
// (verify-08): one space between tokens, comments dropped, strings and
// names re-encoded so that no byte inside them can be read as anything
// else, "<<" and ">>" as their own tokens. pdfjs reads this copy, never
// the caller's bytes, so a place where its lexer and ours would disagree
// can no longer hide work from the content caps: pdfjs sees the tokens
// we counted. Inline images are dropped, data and all: text extraction
// does not use them, and their end is found by heuristics that differ
// between readers. In each one's place goes a fill of the unit square,
// the area the image covers, so unit 3's content bounds still see it;
// text extraction ignores fills. A run of regular bytes that pdfjs could split into an
// inline image operator ("qBI") cannot be bounded, so it is refused.
import { isRegularByte, isWhitespaceByte, readContentToken, skipWhitespace, type ContentToken } from '@/pdf-worker/read-content-token';

export const CANONICAL_UNBOUNDED = Symbol('canonical-unbounded');

// The longest string operand, in bytes once decoded (verify-09,
// Follow-up). pdfjs and the layout keep work per glyph of a string, so 4
// pages of one 4 MB string each peaked 455 to 540 MB above baseline,
// though within every other cap. The longest string we found in a real
// file is 144 bytes (a LibreOffice export); a producer that writes a
// paragraph in one string stays far below this.
export const MAX_STRING_BYTES = 64 * 1024;
// A literal string's escapes take up to four bytes for one, so a longer
// token cannot fit the cap; it is refused before it is decoded.
const MAX_STRING_TOKEN_BYTES = 4 * MAX_STRING_BYTES + 2;

const SPACE = 0x20;
const INLINE_IMAGE_AREA = new TextEncoder().encode(' 0 0 1 1 re f');
const NUMBER_SIGN = 0x23;
const OPEN_PARENTHESIS = 0x28;
const CLOSE_PARENTHESIS = 0x29;
const BACKSLASH = 0x5c;
const GREATER_THAN = 0x3e;
const LESS_THAN = 0x3c;
const SOLIDUS = 0x2f;
const LINE_FEED = 0x0a;
const CARRIAGE_RETURN = 0x0d;
const HEX_DIGITS = Uint8Array.from('0123456789ABCDEF', (character) => character.charCodeAt(0));
const LITERAL_ESCAPES: Readonly<Record<number, number>> = { 0x6e: LINE_FEED, 0x72: CARRIAGE_RETURN, 0x74: 0x09, 0x62: 0x08, 0x66: 0x0c };

function unbounded(): never {
  // eslint-disable-next-line @typescript-eslint/only-throw-error -- a private sentinel, caught by buildAnalysisCopy
  throw CANONICAL_UNBOUNDED;
}

type ByteWriter = {
  readonly push: (byte: number) => void;
  readonly pushRange: (source: Uint8Array, start: number, end: number) => void;
  readonly finish: () => Uint8Array;
};

// A growing buffer that refuses to pass cap bytes.
function createByteWriter(cap: number): ByteWriter {
  let buffer = new Uint8Array(4096);
  let length = 0;
  const reserve = (more: number): void => {
    if (length + more > cap) unbounded();
    if (length + more <= buffer.length) return;
    const grown = new Uint8Array(Math.min(cap, Math.max(buffer.length * 2, length + more)));
    grown.set(buffer.subarray(0, length));
    buffer = grown;
  };
  return {
    push: (byte) => {
      reserve(1);
      buffer[length] = byte;
      length += 1;
    },
    pushRange: (source, start, end) => {
      reserve(end - start);
      buffer.set(source.subarray(start, end), length);
      length += end - start;
    },
    finish: () => buffer.slice(0, length),
  };
}

function readHexDigit(byte: number | undefined): number {
  if (byte === undefined) return -1;
  if (byte >= 0x30 && byte <= 0x39) return byte - 0x30;
  if (byte >= 0x41 && byte <= 0x46) return byte - 0x37;
  if (byte >= 0x61 && byte <= 0x66) return byte - 0x57;
  return -1;
}

function isOctalDigit(byte: number | undefined): boolean {
  return byte !== undefined && byte >= 0x30 && byte <= 0x37;
}

function writeHexByte(out: ByteWriter, byte: number): void {
  out.push(HEX_DIGITS[byte >> 4] ?? 0x30);
  out.push(HEX_DIGITS[byte & 0x0f] ?? 0x30);
}

// A name's bytes after the solidus, with #xx escapes read as pdfjs reads
// them: two hex digits of either case make a byte, anything else is kept.
export function decodeName(content: Uint8Array, token: ContentToken): number[] {
  const bytes: number[] = [];
  for (let index = token.start + 1; index < token.end;) {
    const byte = content[index] ?? 0;
    const high = byte === NUMBER_SIGN && index + 1 < token.end ? readHexDigit(content[index + 1]) : -1;
    const low = high !== -1 && index + 2 < token.end ? readHexDigit(content[index + 2]) : -1;
    if (low !== -1) {
      bytes.push((high << 4) | low);
      index += 3;
    } else {
      bytes.push(byte);
      index += 1;
    }
  }
  return bytes;
}

// Every byte that is not a plain printable regular byte is written #XX.
function writeName(out: ByteWriter, bytes: readonly number[]): void {
  out.push(SOLIDUS);
  for (const byte of bytes) {
    if (byte > 0x20 && byte < 0x7f && byte !== NUMBER_SIGN && isRegularByte(byte)) {
      out.push(byte);
    } else {
      out.push(NUMBER_SIGN);
      writeHexByte(out, byte);
    }
  }
}

// An escape after a backslash at index: the bytes it stands for and the
// index after it. Up to three octal digits make one byte; a backslash
// before a line end continues the string.
function readEscape(content: Uint8Array, index: number): { readonly bytes: readonly number[]; readonly next: number } {
  const byte = content[index];
  if (byte === undefined) return { bytes: [], next: index };
  if (isOctalDigit(byte)) {
    let value = 0;
    let next = index;
    for (; next < index + 3 && isOctalDigit(content[next]); next += 1) value = value * 8 + (content[next] ?? 0x30) - 0x30;
    return { bytes: [value & 0xff], next };
  }
  if (byte === CARRIAGE_RETURN) return { bytes: [], next: content[index + 1] === LINE_FEED ? index + 2 : index + 1 };
  if (byte === LINE_FEED) return { bytes: [], next: index + 1 };
  return { bytes: [LITERAL_ESCAPES[byte] ?? byte], next: index + 1 };
}

// A literal string's bytes, with nested parentheses and escapes read.
export function decodeLiteralString(content: Uint8Array, token: ContentToken): number[] {
  const bytes: number[] = [];
  let depth = 1;
  for (let index = token.start + 1; index < token.end;) {
    const byte = content[index] ?? 0;
    if (byte === BACKSLASH) {
      const escape = readEscape(content, index + 1);
      bytes.push(...escape.bytes);
      index = escape.next;
      continue;
    }
    if (byte === OPEN_PARENTHESIS) depth += 1;
    if (byte === CLOSE_PARENTHESIS) depth -= 1;
    if (depth === 0) break;
    bytes.push(byte);
    index += 1;
  }
  return bytes;
}

// True for a terminated literal string of printable bytes without
// backslashes, which every reader reads the same way, so it is copied as
// it is: most text, and much faster than decoding it.
function isPlainLiteralString(content: Uint8Array, token: ContentToken): boolean {
  let depth = 1;
  for (let index = token.start + 1; index < token.end; index += 1) {
    const byte = content[index] ?? 0;
    if (byte < 0x20 || byte >= 0x7f || byte === BACKSLASH) return false;
    if (byte === OPEN_PARENTHESIS) depth += 1;
    if (byte === CLOSE_PARENTHESIS) depth -= 1;
    if (depth === 0) return index === token.end - 1;
  }
  return false;
}

// A hex string's bytes: whitespace and other non-hex bytes are skipped,
// and an odd last digit is followed by 0, as pdfjs reads it.
export function decodeHexString(content: Uint8Array, token: ContentToken): number[] {
  const bytes: number[] = [];
  let high = -1;
  for (let index = token.start + 1; index < token.end && content[index] !== GREATER_THAN; index += 1) {
    const digit = readHexDigit(content[index]);
    if (digit === -1) continue;
    if (high === -1) {
      high = digit;
    } else {
      bytes.push((high << 4) | digit);
      high = -1;
    }
  }
  if (high !== -1) bytes.push(high << 4);
  return bytes;
}

// Printable ASCII stays a literal string, so a dense page does not
// double in size; anything else is written in hex.
function writeString(out: ByteWriter, bytes: readonly number[]): void {
  if (bytes.every((byte) => byte >= 0x20 && byte < 0x7f)) {
    out.push(OPEN_PARENTHESIS);
    for (const byte of bytes) {
      if (byte === OPEN_PARENTHESIS || byte === CLOSE_PARENTHESIS || byte === BACKSLASH) out.push(BACKSLASH);
      out.push(byte);
    }
    out.push(CLOSE_PARENTHESIS);
    return;
  }
  out.push(LESS_THAN);
  for (const byte of bytes) writeHexByte(out, byte);
  out.push(GREATER_THAN);
}

function isText(content: Uint8Array, token: ContentToken, text: string): boolean {
  if (token.end - token.start !== text.length) return false;
  for (let offset = 0; offset < text.length; offset += 1) if (content[token.start + offset] !== text.charCodeAt(offset)) return false;
  return true;
}

function containsPair(content: Uint8Array, token: ContentToken, pair: string): boolean {
  for (let index = token.start; index + 1 < token.end; index += 1) {
    if (content[index] === pair.charCodeAt(0) && content[index + 1] === pair.charCodeAt(1)) return true;
  }
  return false;
}

const COLOR_COMPONENTS: Readonly<Record<string, number>> = {
  G: 1, DeviceGray: 1, CalGray: 1, I: 1, Indexed: 1, RGB: 3, DeviceRGB: 3, CalRGB: 3, CMYK: 4, DeviceCMYK: 4,
};

function readTokenText(content: Uint8Array, token: ContentToken): string {
  const from = token.kind === 'name' ? token.start + 1 : token.start;
  return String.fromCharCode(...content.subarray(from, Math.min(token.end, from + 32)));
}

// The data length of an unfiltered inline image from its dictionary, or
// null when it cannot be told; then its end is searched for.
function readImageLength(entries: ReadonlyMap<string, string>): number | null {
  if (entries.has('F') || entries.has('Filter')) return null;
  const read = (short: string, long: string): string => entries.get(short) ?? entries.get(long) ?? '';
  const isMask = read('IM', 'ImageMask') === 'true';
  const bits = isMask ? 1 : Number(read('BPC', 'BitsPerComponent'));
  const components = isMask ? 1 : COLOR_COMPONENTS[read('CS', 'ColorSpace')] ?? Number.NaN;
  const length = Number(read('H', 'Height')) * Math.ceil((Number(read('W', 'Width')) * bits * components) / 8);
  return Number.isSafeInteger(length) && length >= 0 ? length : null;
}

function isImageEnd(content: Uint8Array, index: number, dataStart: number): boolean {
  return content[index] === 0x45 && content[index + 1] === 0x49 && (index === dataStart || isWhitespaceByte(content[index - 1])) && !isRegularByte(content[index + 2]);
}

// The index after an inline image's EI, from the byte after its ID: at
// the length its dictionary gives when EI follows there, else at the
// first EI between whitespace and a non-regular byte, else the end.
function skipImageData(content: Uint8Array, dataStart: number, length: number | null): number {
  if (length !== null) {
    const after = skipWhitespace(content, dataStart + length);
    if (isImageEnd(content, after, after)) return after + 2;
  }
  for (let index = content.indexOf(0x45, dataStart); index !== -1; index = content.indexOf(0x45, index + 1)) {
    if (isImageEnd(content, index, dataStart)) return index + 2;
  }
  return content.length;
}

// The index after an inline image whose BI token ends at start.
function skipInlineImage(content: Uint8Array, start: number): number {
  const entries = new Map<string, string>();
  let key: string | null = null;
  for (let index = skipWhitespace(content, start); index < content.length;) {
    const token = readContentToken(content, index);
    if (token.kind === 'regular' && isText(content, token, 'ID')) return skipImageData(content, token.end + 1, readImageLength(entries));
    const text = readTokenText(content, token);
    if (key !== null) entries.set(key, text);
    key = key === null && token.kind === 'name' ? text : null;
    index = skipWhitespace(content, token.end);
  }
  return content.length;
}

// A string's bytes once decoded, refused past the cap.
function readStringBytes(content: Uint8Array, token: ContentToken): number[] {
  if (token.end - token.start > MAX_STRING_TOKEN_BYTES) unbounded();
  const bytes = token.kind === 'hex_string' ? decodeHexString(content, token) : decodeLiteralString(content, token);
  if (bytes.length > MAX_STRING_BYTES) unbounded();
  return bytes;
}

// A plain literal string is copied as it is, any other re-encoded.
function writeLiteralString(out: ByteWriter, content: Uint8Array, token: ContentToken): void {
  if (isPlainLiteralString(content, token) && token.end - token.start - 2 <= MAX_STRING_BYTES) out.pushRange(content, token.start, token.end);
  else writeString(out, readStringBytes(content, token));
}

// Writes one token and returns the index after it.
function writeToken(out: ByteWriter, content: Uint8Array, token: ContentToken): number {
  switch (token.kind) {
    case 'comment': return token.end;
    case 'regular':
      if (isText(content, token, 'BI')) {
        out.pushRange(INLINE_IMAGE_AREA, 0, INLINE_IMAGE_AREA.length);
        return skipInlineImage(content, token.end);
      }
      if (containsPair(content, token, 'BI')) unbounded();
      out.push(SPACE);
      out.pushRange(content, token.start, token.end);
      return token.end;
    case 'name':
      out.push(SPACE);
      writeName(out, decodeName(content, token));
      return token.end;
    case 'literal_string':
      out.push(SPACE);
      writeLiteralString(out, content, token);
      return token.end;
    case 'hex_string':
      out.push(SPACE);
      writeString(out, readStringBytes(content, token));
      return token.end;
    case 'bracket':
      out.push(SPACE);
      out.pushRange(content, token.start, token.end);
      return token.end;
  }
}

// The canonical form of content, at most cap bytes.
export function canonicalizeContent(content: Uint8Array, cap: number): Uint8Array {
  const out = createByteWriter(cap);
  for (let index = skipWhitespace(content, 0); index < content.length;) {
    index = skipWhitespace(content, writeToken(out, content, readContentToken(content, index)));
  }
  return out.finish();
}
