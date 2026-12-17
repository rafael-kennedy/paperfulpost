// One lexer for content streams, shared by the content caps and the
// analysis copy (verify-08). It follows ISO 32000-1, 7.2 and pdfjs's
// Lexer where they agree. Where a hostile stream could make the two
// disagree, the analysis copy re-serializes the tokens this lexer saw,
// so pdfjs reads them the same way (see build-analysis-copy.ts).

export const LINE_FEED = 0x0a;
const CARRIAGE_RETURN = 0x0d;
const OPEN_PARENTHESIS = 0x28;
const CLOSE_PARENTHESIS = 0x29;
const SOLIDUS = 0x2f;
const PERCENT = 0x25;
const LESS_THAN = 0x3c;
const GREATER_THAN = 0x3e;
const BACKSLASH = 0x5c;
// PDF's six whitespace bytes and ten delimiters (ISO 32000-1, 7.2.2);
// every other byte is regular. pdfjs lexes by the same table.
const WHITESPACE = [0x00, 0x09, LINE_FEED, 0x0c, CARRIAGE_RETURN, 0x20];
const DELIMITERS = [OPEN_PARENTHESIS, CLOSE_PARENTHESIS, LESS_THAN, GREATER_THAN, 0x5b, 0x5d, 0x7b, 0x7d, SOLIDUS, PERCENT];
const IS_REGULAR: readonly boolean[] = Array.from({ length: 256 }, (_, byte) => !WHITESPACE.includes(byte) && !DELIMITERS.includes(byte));

// regular: a run of regular bytes (numbers, operators, true, false, null);
// bracket: "<<", ">>" or one other delimiter, as written.
export type ContentTokenKind = 'regular' | 'name' | 'literal_string' | 'hex_string' | 'comment' | 'bracket';

export type ContentToken = { readonly kind: ContentTokenKind; readonly start: number; readonly end: number };

export function isRegularByte(byte: number | undefined): boolean {
  return byte !== undefined && IS_REGULAR[byte] === true;
}

export function isWhitespaceByte(byte: number | undefined): boolean {
  return byte !== undefined && WHITESPACE.includes(byte);
}

// The index of the next byte that is not whitespace, or the end.
export function skipWhitespace(content: Uint8Array, start: number): number {
  let index = start;
  while (isWhitespaceByte(content[index])) index += 1;
  return index;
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
  return Math.min(index, content.length);
}

// The index after a hex string, which pdfjs ends at the first ">".
function skipHexString(content: Uint8Array, start: number): number {
  const end = content.indexOf(GREATER_THAN, start + 1);
  return end === -1 ? content.length : end + 1;
}

function skipRegular(content: Uint8Array, start: number): number {
  let index = start;
  while (isRegularByte(content[index])) index += 1;
  return index;
}

// The token at start, which must not be whitespace. "<<" and ">>" are
// one token each (verify-08, V8-1): read as "<" and a hex string, a
// dictionary bracket hid every Do after it on its line.
export function readContentToken(content: Uint8Array, start: number): ContentToken {
  const byte = content[start];
  const next = content[start + 1];
  const token = (kind: ContentTokenKind, end: number): ContentToken => ({ kind, start, end });
  if (isRegularByte(byte)) return token('regular', skipRegular(content, start));
  if (byte === PERCENT) return token('comment', skipComment(content, start));
  if (byte === OPEN_PARENTHESIS) return token('literal_string', skipLiteralString(content, start));
  if (byte === SOLIDUS) return token('name', skipRegular(content, start + 1));
  if ((byte === LESS_THAN || byte === GREATER_THAN) && next === byte) return token('bracket', start + 2);
  if (byte === LESS_THAN) return token('hex_string', skipHexString(content, start));
  return token('bracket', start + 1);
}

const NUMBER_SIGN = 0x23;

function readHexDigit(byte: number | undefined): number {
  if (byte === undefined) return -1;
  if (byte >= 0x30 && byte <= 0x39) return byte - 0x30;
  if ((byte >= 0x41 && byte <= 0x46) || (byte >= 0x61 && byte <= 0x66)) return (byte & 0x0f) + 9;
  return -1;
}

// A name's bytes after the solidus, up to end (where the name token
// ends), as pdf.js 6.5.438's Lexer.getName decodes them: #xx is one
// byte; after a # that is not followed by two hex digits, the bytes it
// was followed by are kept as written, up to two, whatever they are
// (verify-29, V29-3).
export function decodeNameBytes(bytes: ArrayLike<number>, range: { readonly start: number; readonly end: number }): string {
  let decoded = '';
  for (let index = range.start; index < range.end;) {
    const byte = bytes[index] ?? 0;
    if (byte !== NUMBER_SIGN) {
      decoded += String.fromCharCode(byte);
      index += 1;
      continue;
    }
    // How many bytes after the # pdf.js reads: the first if there is one,
    // the second only if the first is a hex digit.
    const high = index + 1 < range.end ? readHexDigit(bytes[index + 1]) : -1;
    const taken = Math.min(range.end - index - 1, high === -1 ? 1 : 2);
    const low = taken === 2 ? readHexDigit(bytes[index + 2]) : -1;
    if (high !== -1 && low !== -1) decoded += String.fromCharCode((high << 4) | low);
    else decoded += String.fromCharCode(NUMBER_SIGN, ...Array.from({ length: taken }, (_, offset) => bytes[index + 1 + offset] ?? 0));
    index += 1 + taken;
  }
  return decoded;
}
