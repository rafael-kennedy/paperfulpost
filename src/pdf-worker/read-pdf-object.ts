// PDF object syntax (ISO 32000-1, 7.3) over one buffer, for the streaming
// survey (survey-pdf-stream.ts). Values are plain data. A value that runs
// off the end of a buffer that is not yet complete throws NEED_MORE, and
// the survey reads more and tries again; anything malformed throws
// PDF_MALFORMED, which the survey treats as a damaged file. Every name is
// reported, after #xx decoding, so the survey sees each one once.

export type PDFRefValue = { readonly kind: 'ref'; readonly num: number; readonly gen: number };
export type PDFNameValue = { readonly kind: 'name'; readonly name: string };
export type PDFStringValue = { readonly kind: 'string'; readonly bytes: Uint8Array };
export type PDFDictValue = { readonly kind: 'dict'; readonly entries: Map<string, PDFValue> };
export type PDFValue = number | boolean | null | PDFRefValue | PDFNameValue | PDFStringValue | PDFDictValue | readonly PDFValue[];

export type PDFCursor = {
  readonly bytes: Uint8Array;
  position: number;
  // The buffer holds the rest of the input.
  readonly complete: boolean;
  readonly onName: (name: string) => void;
  depth: number;
  // Values left to read in the whole survey, shared by every cursor of
  // one pass: a file of millions of tiny values costs us their objects.
  readonly budget?: { remaining: number };
};

export const NEED_MORE = Symbol('need-more');
export const PDF_MALFORMED = Symbol('pdf-malformed');
export const PDF_TOO_COMPLEX = Symbol('pdf-too-complex');

const MAX_DEPTH = 64;
const MAX_WORD = 255;
const END = -1;

function needMore(): never {
  // eslint-disable-next-line @typescript-eslint/only-throw-error -- a private sentinel, caught by the survey
  throw NEED_MORE;
}

export function malformed(): never {
  // eslint-disable-next-line @typescript-eslint/only-throw-error -- a private sentinel, caught by the survey
  throw PDF_MALFORMED;
}

export function isWhitespace(byte: number): boolean {
  return byte === 0x20 || byte === 0x0a || byte === 0x0d || byte === 0x09 || byte === 0x0c || byte === 0x00;
}

export function isDelimiter(byte: number): boolean {
  return byte === 0x28 || byte === 0x29 || byte === 0x3c || byte === 0x3e || byte === 0x5b || byte === 0x5d || byte === 0x7b || byte === 0x7d || byte === 0x2f || byte === 0x25;
}

export function peekByte(cursor: PDFCursor, ahead = 0): number {
  const at = cursor.position + ahead;
  if (at < cursor.bytes.length) return cursor.bytes[at] ?? END;
  if (cursor.complete) return END;
  return needMore();
}

export function skipWhitespace(cursor: PDFCursor): void {
  for (let byte = peekByte(cursor); byte !== END; byte = peekByte(cursor)) {
    if (byte === 0x25) {
      while (peekByte(cursor) !== 0x0a && peekByte(cursor) !== 0x0d && peekByte(cursor) !== END) cursor.position += 1;
    } else if (isWhitespace(byte)) {
      cursor.position += 1;
    } else {
      return;
    }
  }
}

// A run of regular bytes, such as a keyword or a number. At the end of an
// incomplete buffer it needs more, since the run may go on.
// No keyword or number is anywhere near MAX_WORD bytes; a longer run is
// refused before it becomes a string (verify-21, V21-8).
export function readWord(cursor: PDFCursor): string {
  skipWhitespace(cursor);
  const start = cursor.position;
  for (let byte = peekByte(cursor); byte !== END && !isWhitespace(byte) && !isDelimiter(byte); byte = peekByte(cursor)) {
    cursor.position += 1;
    if (cursor.position - start > MAX_WORD) malformed();
  }
  if (cursor.position === start && peekByte(cursor) !== END) cursor.position += 1;
  return String.fromCharCode(...cursor.bytes.subarray(start, cursor.position));
}

function readHexDigit(byte: number): number {
  if (byte >= 0x30 && byte <= 0x39) return byte - 0x30;
  if (byte >= 0x41 && byte <= 0x46) return byte - 0x37;
  if (byte >= 0x61 && byte <= 0x66) return byte - 0x57;
  return malformed();
}

function readName(cursor: PDFCursor): PDFNameValue {
  cursor.position += 1;
  const start = cursor.position;
  for (let byte = peekByte(cursor); byte !== END && !isWhitespace(byte) && !isDelimiter(byte); byte = peekByte(cursor)) cursor.position += 1;
  const raw = cursor.bytes.subarray(start, cursor.position);
  let name = '';
  for (let index = 0; index < raw.length; index += 1) {
    const byte = raw[index] ?? 0;
    if (byte === 0x23 && index + 2 < raw.length) {
      name += String.fromCharCode(readHexDigit(raw[index + 1] ?? 0) * 16 + readHexDigit(raw[index + 2] ?? 0));
      index += 2;
    } else {
      name += String.fromCharCode(byte);
    }
  }
  cursor.onName(name);
  return { kind: 'name', name };
}

function readHexString(cursor: PDFCursor): PDFStringValue {
  cursor.position += 1;
  const digits: number[] = [];
  for (let byte = peekByte(cursor); byte !== 0x3e; byte = peekByte(cursor)) {
    if (byte === END) malformed();
    if (!isWhitespace(byte)) digits.push(readHexDigit(byte));
    cursor.position += 1;
  }
  cursor.position += 1;
  if (digits.length % 2 === 1) digits.push(0);
  const bytes = new Uint8Array(digits.length / 2);
  for (let index = 0; index < bytes.length; index += 1) bytes[index] = (digits[2 * index] ?? 0) * 16 + (digits[2 * index + 1] ?? 0);
  return { kind: 'string', bytes };
}

const ESCAPES: ReadonlyMap<number, number> = new Map([[0x6e, 0x0a], [0x72, 0x0d], [0x74, 0x09], [0x62, 0x08], [0x66, 0x0c], [0x28, 0x28], [0x29, 0x29], [0x5c, 0x5c]]);

function readOctal(cursor: PDFCursor, first: number): number {
  let value = first - 0x30;
  for (let count = 0; count < 2 && peekByte(cursor) >= 0x30 && peekByte(cursor) <= 0x37; count += 1) {
    value = value * 8 + peekByte(cursor) - 0x30;
    cursor.position += 1;
  }
  return value & 0xff;
}

// One escape after a backslash: its byte, or null for a line continuation.
function readEscape(cursor: PDFCursor): number | null {
  const escaped = peekByte(cursor);
  cursor.position += 1;
  const mapped = ESCAPES.get(escaped);
  if (mapped !== undefined) return mapped;
  if (escaped >= 0x30 && escaped <= 0x37) return readOctal(cursor, escaped);
  if (escaped === 0x0d) {
    if (peekByte(cursor) === 0x0a) cursor.position += 1;
    return null;
  }
  return escaped === 0x0a ? null : escaped;
}

function readLiteralString(cursor: PDFCursor): PDFStringValue {
  cursor.position += 1;
  const out: number[] = [];
  let nesting = 1;
  for (;;) {
    const byte = peekByte(cursor);
    if (byte === END) malformed();
    cursor.position += 1;
    if (byte === 0x5c) {
      const escaped = readEscape(cursor);
      if (escaped !== null) out.push(escaped);
      continue;
    }
    if (byte === 0x28) nesting += 1;
    if (byte === 0x29) nesting -= 1;
    if (nesting === 0) return { kind: 'string', bytes: Uint8Array.from(out) };
    out.push(byte);
  }
}

function readArray(cursor: PDFCursor): PDFValue[] {
  cursor.position += 1;
  const values: PDFValue[] = [];
  for (;;) {
    skipWhitespace(cursor);
    if (peekByte(cursor) === 0x5d) break;
    if (peekByte(cursor) === END) malformed();
    values.push(readPDFValue(cursor));
  }
  cursor.position += 1;
  return values;
}

function readDict(cursor: PDFCursor): PDFDictValue {
  cursor.position += 2;
  const entries = new Map<string, PDFValue>();
  for (;;) {
    skipWhitespace(cursor);
    if (peekByte(cursor) === 0x3e) break;
    if (peekByte(cursor) !== 0x2f) malformed();
    const key = readName(cursor);
    entries.set(key.name, readPDFValue(cursor));
  }
  if (peekByte(cursor, 1) !== 0x3e) malformed();
  cursor.position += 2;
  return { kind: 'dict', entries };
}

const NUMBER_PATTERN = /^[+-]?(?:\d+\.?\d*|\.\d+)$/u;
const INTEGER_PATTERN = /^\d+$/u;

// "n g R" after an unsigned integer, else the integer alone.
function readNumberOrRef(cursor: PDFCursor, word: string): PDFValue {
  if (!INTEGER_PATTERN.test(word)) return Number(word);
  const resume = cursor.position;
  const gen = readWord(cursor);
  if (INTEGER_PATTERN.test(gen) && readWord(cursor) === 'R') return { kind: 'ref', num: Number(word), gen: Number(gen) };
  cursor.position = resume;
  return Number(word);
}

function readKeywordOrNumber(cursor: PDFCursor): PDFValue {
  const word = readWord(cursor);
  if (word === 'true') return true;
  if (word === 'false') return false;
  if (word === 'null') return null;
  if (!NUMBER_PATTERN.test(word)) return malformed();
  return readNumberOrRef(cursor, word);
}

function readValueAt(cursor: PDFCursor): PDFValue {
  skipWhitespace(cursor);
  const byte = peekByte(cursor);
  if (byte === 0x2f) return readName(cursor);
  if (byte === 0x28) return readLiteralString(cursor);
  if (byte === 0x5b) return readArray(cursor);
  if (byte === 0x3c) return peekByte(cursor, 1) === 0x3c ? readDict(cursor) : readHexString(cursor);
  if (byte === END) return malformed();
  return readKeywordOrNumber(cursor);
}

export function readPDFValue(cursor: PDFCursor): PDFValue {
  if (cursor.budget !== undefined && --cursor.budget.remaining < 0) {
    // eslint-disable-next-line @typescript-eslint/only-throw-error -- a private sentinel, caught by the survey
    throw PDF_TOO_COMPLEX;
  }
  cursor.depth += 1;
  if (cursor.depth > MAX_DEPTH) malformed();
  try {
    return readValueAt(cursor);
  } finally {
    cursor.depth -= 1;
  }
}

export function isRefValue(value: PDFValue | undefined): value is PDFRefValue {
  return typeof value === 'object' && value !== null && !Array.isArray(value) && 'kind' in value && value.kind === 'ref';
}

export function isDictValue(value: PDFValue | undefined): value is PDFDictValue {
  return typeof value === 'object' && value !== null && !Array.isArray(value) && 'kind' in value && value.kind === 'dict';
}

export function isNameValue(value: PDFValue | undefined, name?: string): value is PDFNameValue {
  if (typeof value !== 'object' || value === null || Array.isArray(value) || !('kind' in value) || value.kind !== 'name') return false;
  return name === undefined || value.name === name;
}

export function isArrayValue(value: PDFValue | undefined): value is readonly PDFValue[] {
  return Array.isArray(value);
}

function formatPDFNumber(value: number): string {
  if (Number.isInteger(value)) return String(value);
  if (Math.abs(value) < 1e-9) return '0';
  const text = String(value);
  return text.includes('e') ? value.toFixed(10).replace(/\.?0+$/u, '') : text;
}

function formatPDFName(name: string): string {
  let out = '/';
  for (let index = 0; index < name.length; index += 1) {
    const code = name.charCodeAt(index);
    const plain = code > 0x20 && code < 0x7f && code !== 0x23 && !isDelimiter(code);
    out += plain ? name.charAt(index) : `#${code.toString(16).padStart(2, '0')}`;
  }
  return out;
}

// A value written back as PDF text, strings in hex, for the tail and the
// skeleton.
export function formatPDFValue(value: PDFValue): string {
  if (value === null) return 'null';
  if (typeof value === 'boolean') return value ? 'true' : 'false';
  if (typeof value === 'number') return formatPDFNumber(value);
  if (isArrayValue(value)) return `[${value.map(formatPDFValue).join(' ')}]`;
  switch (value.kind) {
    case 'ref': return `${value.num} ${value.gen} R`;
    case 'name': return formatPDFName(value.name);
    case 'string': return `<${Array.from(value.bytes, (byte) => byte.toString(16).padStart(2, '0')).join('')}>`;
    case 'dict': return `<<${[...value.entries].map(([key, entry]) => `${formatPDFName(key)} ${formatPDFValue(entry)}`).join(' ')}>>`;
  }
}

// A cursor over a whole buffer, for object streams and the tail's checks.
export function createCompleteCursor(bytes: Uint8Array, onName: (name: string) => void = () => undefined, budget?: { remaining: number }): PDFCursor {
  return budget === undefined ? { bytes, position: 0, complete: true, onName, depth: 0 } : { bytes, position: 0, complete: true, onName, depth: 0, budget };
}
