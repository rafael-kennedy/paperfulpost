// Where pdf.js 6.5.438 resumes reading a content stream after an inline
// image's data (plan 0002, Revision: streaming upload and incremental
// stamping, Security analysis, item 4; verify-32, V32-2). A port of
// Parser.makeInlineImage's end finders, byte for byte:
// findDCTDecodeInlineStreamEnd, findASCII85DecodeInlineStreamEnd,
// findASCIIHexDecodeInlineStreamEnd (each then inlineStreamSkipEI) and
// findDefaultInlineStreamEnd, whose check of the bytes after an "EI" runs
// a second Lexer over them. find-decodable-image.ts skips the data this
// returns, so "BI" byte pairs inside image data are no longer read as
// dictionaries. Where this cannot be sure of the place (a lexer error in
// that check, a DCT walk that would not end, the work budget spent), it
// returns a place pdf.js cannot resume before, and the caller reads every
// "BI" pair from there on, as before.
import { isRegularByte, isWhitespaceByte } from '@/pdf-worker/read-content-token';

// The image data: the content, where the data starts (the byte after the
// one pdf.js's lexer read after "ID") and the name of the first filter.
export type InlineImageData = { readonly content: Uint8Array; readonly start: number; readonly filter: string | undefined };
// Bytes the caller lets this read, shared with its own token reading.
export type ImageEndWork = { budget: number };
// inStep: pdf.js resumes its lexer at `at`, with whitespace as its
// current byte. Otherwise `at` is a place it cannot resume before.
export type InlineImageEnd = { readonly inStep: boolean; readonly at: number };

const E = 0x45;
const I = 0x49;
const SPACE = 0x20;
const LINE_FEED = 0x0a;
const CARRIAGE_RETURN = 0x0d;
const TILDE = 0x7e;
const GREATER_THAN = 0x3e;
// findDefaultInlineStreamEnd's n: bytes checked for ASCII, and 5n lexed.
const FOLLOWING_BYTES = 15;
const LEXED_BYTES = 5 * FOLLOWING_BYTES;

// EvaluatorPreprocessor.opMap, the lexer's knownCommands: numArgs and
// variableArgs, or null for a prefix the lexer keeps reading through.
const KNOWN_COMMANDS: ReadonlyMap<string, readonly [number, boolean] | null> = new Map([
  ['w', [1, false]], ['J', [1, false]], ['j', [1, false]], ['M', [1, false]], ['d', [2, false]], ['ri', [1, false]], ['i', [1, false]], ['gs', [1, false]],
  ['q', [0, false]], ['Q', [0, false]], ['cm', [6, false]], ['m', [2, false]], ['l', [2, false]], ['c', [6, false]], ['v', [4, false]], ['y', [4, false]],
  ['h', [0, false]], ['re', [4, false]], ['S', [0, false]], ['s', [0, false]], ['f', [0, false]], ['F', [0, false]], ['f*', [0, false]], ['B', [0, false]],
  ['B*', [0, false]], ['b', [0, false]], ['b*', [0, false]], ['n', [0, false]], ['W', [0, false]], ['W*', [0, false]], ['BT', [0, false]], ['ET', [0, false]],
  ['Tc', [1, false]], ['Tw', [1, false]], ['Tz', [1, false]], ['TL', [1, false]], ['Tf', [2, false]], ['Tr', [1, false]], ['Ts', [1, false]], ['Td', [2, false]],
  ['TD', [2, false]], ['Tm', [6, false]], ['T*', [0, false]], ['Tj', [1, false]], ['TJ', [1, false]], ["'", [1, false]], ['"', [3, false]], ['d0', [2, false]],
  ['d1', [6, false]], ['CS', [1, false]], ['cs', [1, false]], ['SC', [4, true]], ['SCN', [33, true]], ['sc', [4, true]], ['scn', [33, true]], ['G', [1, false]],
  ['g', [1, false]], ['RG', [3, false]], ['rg', [3, false]], ['K', [4, false]], ['k', [4, false]], ['sh', [1, false]], ['BI', [0, false]], ['ID', [0, false]],
  ['EI', [1, false]], ['Do', [1, false]], ['MP', [1, false]], ['DP', [2, false]], ['BMC', [1, false]], ['BDC', [2, false]], ['EMC', [0, false]], ['BX', [0, false]],
  ['EX', [0, false]], ['BM', null], ['BD', null], ['true', null], ['fa', null], ['fal', null], ['fals', null], ['false', null], ['nu', null], ['nul', null], ['null', null],
]);
const WORDS: ReadonlySet<string> = new Set(['true', 'false', 'null']);

// A pdf.js Stream over the content: getByte, and skip by assignment.
type ByteStream = { readonly bytes: Uint8Array; pos: number };

function getByte(stream: ByteStream): number {
  return stream.pos < stream.bytes.length ? stream.bytes[stream.pos++] ?? -1 : -1;
}

function getUint16(stream: ByteStream): number {
  const high = getByte(stream);
  const low = getByte(stream);
  return high === -1 || low === -1 ? -1 : (high << 8) + low;
}

// pdf.js's Lexer over the bytes findDefaultInlineStreamEnd peeks, to the
// extent its check needs: each object is a command (by name), a value or
// the end. A FormatError is thrown as LEXER_ERROR.
type WindowLexer = ByteStream & { current: number };
type LexedObject = { readonly kind: 'end' } | { readonly kind: 'value' } | { readonly kind: 'command'; readonly name: string };
const LEXER_ERROR = Symbol('lexer error');
const END: LexedObject = { kind: 'end' };
const VALUE: LexedObject = { kind: 'value' };

function failLexing(): never {
  // eslint-disable-next-line @typescript-eslint/only-throw-error -- a private sentinel, caught by checkCommandRun
  throw LEXER_ERROR;
}

function nextChar(lexer: WindowLexer): number {
  lexer.current = getByte(lexer);
  return lexer.current;
}

function peekChar(lexer: WindowLexer): number {
  return lexer.pos < lexer.bytes.length ? lexer.bytes[lexer.pos] ?? -1 : -1;
}

// pdf.js's specialChars: whitespace or a delimiter; never the end.
function isSpecial(byte: number): boolean {
  return byte >= 0 && !isRegularByte(byte);
}

function isDigit(byte: number): boolean {
  return byte >= 0x30 && byte <= 0x39;
}

function isHexDigit(byte: number): boolean {
  return isDigit(byte) || (byte >= 0x41 && byte <= 0x46) || (byte >= 0x61 && byte <= 0x66);
}

function isOctalDigit(byte: number): boolean {
  return byte >= 0x30 && byte <= 0x37;
}

// Lexer.getNumber's leading sign, line ends and point.
function readNumberStart(lexer: WindowLexer): { readonly first: number; readonly point: boolean } {
  let byte = lexer.current;
  if (byte === 0x2d) {
    byte = nextChar(lexer);
    if (byte === 0x2d) byte = nextChar(lexer);
  } else if (byte === 0x2b) byte = nextChar(lexer);
  while (byte === LINE_FEED || byte === CARRIAGE_RETURN) byte = nextChar(lexer);
  if (byte !== 0x2e) return { first: byte, point: false };
  return { first: nextChar(lexer), point: true };
}

// Bytes after which getNumber returns 0 instead of throwing: pdf.js's
// isWhiteSpace (four bytes, not six), "(", "<" and the end.
const NUMBER_STOPS: ReadonlySet<number> = new Set([SPACE, 0x09, CARRIAGE_RETURN, LINE_FEED, 0x28, 0x3c, -1]);

// Lexer.getNumber, which isWhiteSpace (four bytes, not six) lets end early.
function readNumber(lexer: WindowLexer): void {
  const { first, point } = readNumberStart(lexer);
  if (!isDigit(first)) {
    if (NUMBER_STOPS.has(first)) return;
    failLexing();
  }
  let seenPoint = point;
  for (let byte = nextChar(lexer); byte >= 0; byte = nextChar(lexer)) {
    if (byte === 0x2e) {
      if (seenPoint) return;
      seenPoint = true;
    } else if (!isDigit(byte) && byte !== 0x2d) return;
  }
}

// One escape in Lexer.getString, from the byte after the backslash.
// Returns the next byte to read and whether it is already read.
function readEscape(lexer: WindowLexer): { readonly byte: number; readonly buffered: boolean } {
  const byte = nextChar(lexer);
  if (isOctalDigit(byte)) {
    const second = nextChar(lexer);
    if (!isOctalDigit(second)) return { byte: second, buffered: true };
    const third = nextChar(lexer);
    return { byte: third, buffered: !isOctalDigit(third) };
  }
  if (byte === CARRIAGE_RETURN && peekChar(lexer) === LINE_FEED) nextChar(lexer);
  return { byte, buffered: false };
}

// Lexer.getString: parentheses balance, escapes take the bytes they take.
function readString(lexer: WindowLexer): void {
  let depth = 1;
  let byte = nextChar(lexer);
  for (;;) {
    let buffered = false;
    if (byte === -1) return;
    if (byte === 0x28) depth += 1;
    else if (byte === 0x29) {
      depth -= 1;
      if (depth === 0) {
        nextChar(lexer);
        return;
      }
    } else if (byte === 0x5c) {
      ({ byte, buffered } = readEscape(lexer));
      if (byte === -1) return;
    }
    if (!buffered) byte = nextChar(lexer);
  }
}

// Lexer.getName: a # takes the next byte unless it is special, and a
// second when the first is a hex digit, unless that one is special.
function readName(lexer: WindowLexer): void {
  for (let byte = nextChar(lexer); byte >= 0 && !isSpecial(byte); byte = nextChar(lexer)) {
    if (byte !== 0x23) continue;
    const high = nextChar(lexer);
    if (isSpecial(high)) return;
    if (!isHexDigit(high)) continue;
    const low = nextChar(lexer);
    if (!isHexDigit(low) && isSpecial(low)) return;
  }
}

// Lexer.getHexString: to the first ">".
function readHexString(lexer: WindowLexer): void {
  for (let byte = lexer.current; byte >= 0; byte = nextChar(lexer)) {
    if (byte === GREATER_THAN) {
      nextChar(lexer);
      return;
    }
  }
}

// Lexer.getObj's delimiter cases, or undefined for a command's first byte.
function readDelimiter(lexer: WindowLexer, byte: number): LexedObject | undefined {
  const name = String.fromCharCode(byte);
  if (byte === 0x5b || byte === 0x5d || byte === 0x7b || byte === 0x7d) {
    nextChar(lexer);
    return { kind: 'command', name };
  }
  if (byte === 0x29) {
    nextChar(lexer);
    failLexing();
  }
  if (byte !== 0x3c && byte !== GREATER_THAN) return undefined;
  const second = nextChar(lexer);
  if (second === byte) {
    nextChar(lexer);
    return { kind: 'command', name: name + name };
  }
  if (byte === GREATER_THAN) return { kind: 'command', name };
  readHexString(lexer);
  return VALUE;
}

// Lexer.getObj's command: a byte outside ASCII before an ASCII one is a
// command alone; otherwise regular bytes, split after a known command
// that the next byte would not extend.
function isASCII(byte: number): boolean {
  return byte >= 0x20 && byte <= 0x7f;
}

function readCommand(lexer: WindowLexer, byte: number): LexedObject {
  let name = String.fromCharCode(byte);
  if (!isASCII(byte) && isASCII(peekChar(lexer))) {
    nextChar(lexer);
    return { kind: 'command', name };
  }
  let known = KNOWN_COMMANDS.has(name);
  for (let next = nextChar(lexer); next >= 0 && !isSpecial(next); next = nextChar(lexer)) {
    const longer = name + String.fromCharCode(next);
    if (known && !KNOWN_COMMANDS.has(longer)) break;
    if (name.length === 128) failLexing();
    name = longer;
    known = KNOWN_COMMANDS.has(name);
  }
  return WORDS.has(name) ? VALUE : { kind: 'command', name };
}

// Lexer.getObj's whitespace and comment skipping; the first byte of the
// object, or -1 at the end.
function skipBlank(lexer: WindowLexer): number {
  let comment = false;
  for (let byte = lexer.current; ; byte = nextChar(lexer)) {
    if (byte < 0) return byte;
    if (comment) comment = byte !== LINE_FEED && byte !== CARRIAGE_RETURN;
    else if (byte === 0x25) comment = true;
    else if (!isWhitespaceByte(byte)) return byte;
  }
}

function readObject(lexer: WindowLexer): LexedObject {
  const byte = skipBlank(lexer);
  if (byte < 0) return END;
  if (isDigit(byte) || byte === 0x2b || byte === 0x2d || byte === 0x2e) {
    readNumber(lexer);
    return VALUE;
  }
  if (byte === 0x28) {
    readString(lexer);
    return VALUE;
  }
  if (byte === 0x2f) {
    readName(lexer);
    return VALUE;
  }
  return readDelimiter(lexer, byte) ?? readCommand(lexer, byte);
}

// A command after `operands` values: accepted if known with that many
// operands, rejected if unknown, undefined to read on.
function checkCommand(name: string, operands: number): 'accept' | 'reject' | undefined {
  const command = KNOWN_COMMANDS.get(name);
  if (command === undefined || command === null) return 'reject';
  const [count, variable] = command;
  if (variable ? operands <= count : operands === count) return 'accept';
  return undefined;
}

// findDefaultInlineStreamEnd's tmpLexer loop (the operand count starts
// at -1 after a command, as the loop adds one per object): whether the bytes after an
// "EI" start with a known command and the operands it takes, before any
// unknown command or the end. A lexer error leaves pdf.js's makeInlineImage
// by a FormatError, which ends the stream: 'error'.
function readCommandRun(lexer: WindowLexer): 'accept' | 'reject' {
  for (let operands = 0; ; operands += 1) {
    const lexed = readObject(lexer);
    if (lexed.kind === 'end') return 'reject';
    if (lexed.kind !== 'command') continue;
    const verdict = checkCommand(lexed.name, operands);
    if (verdict !== undefined) return verdict;
    operands = -1;
  }
}

function checkCommandRun(bytes: Uint8Array): 'accept' | 'reject' | 'error' {
  const lexer: WindowLexer = { bytes, pos: 0, current: -1 };
  nextChar(lexer);
  try {
    return readCommandRun(lexer);
  } catch (error) {
    if (error === LEXER_ERROR) return 'error';
    throw error;
  }
}

// findDefaultInlineStreamEnd's check of the 15 bytes after "EI" and a
// line end or space: ASCII or line ends, a NUL only before a non-NUL.
function isTextAfter(bytes: Uint8Array): boolean {
  for (let index = 0; index < bytes.length; index += 1) {
    const byte = bytes[index] ?? 0;
    if (byte === 0 && bytes[index + 1] !== 0) continue;
    if (byte !== LINE_FEED && byte !== CARRIAGE_RETURN && (byte < SPACE || byte > 0x7f)) return false;
  }
  return true;
}

type Candidate = 'accept' | 'reject' | 'lost';

// One "EI" followed by a line end or space, at `at` (after that byte).
function checkCandidate(stream: ByteStream, work: ImageEndWork, at: number): Candidate {
  const following = stream.bytes.subarray(at, at + FOLLOWING_BYTES);
  if (following.length === 0) return 'accept';
  work.budget -= LEXED_BYTES;
  if (work.budget < 0) return 'lost';
  if (!isTextAfter(following)) return 'reject';
  const verdict = checkCommandRun(stream.bytes.subarray(at, at + LEXED_BYTES));
  if (verdict === 'error') return 'lost';
  return verdict;
}

const LINE_ENDS_AND_SPACE: ReadonlySet<number> = new Set([SPACE, LINE_FEED, CARRIAGE_RETURN]);

// pdf.js's "EI" state machine: 1 after E, 2 after EI. A byte that does
// not continue the match goes back to 0, even an E.
function nextEIState(state: number, byte: number): number {
  if (state === 0) return byte === E ? 1 : 0;
  if (state === 1) return byte === I ? 2 : 0;
  return 0;
}

function findDefaultEnd(image: InlineImageData, work: ImageEndWork): InlineImageEnd {
  const stream: ByteStream = { bytes: image.content, pos: image.start };
  let state = 0;
  let lastCandidate: number | undefined;
  for (let byte = getByte(stream); byte !== -1; byte = getByte(stream)) {
    if (state !== 2 || !LINE_ENDS_AND_SPACE.has(byte)) {
      state = nextEIState(state, byte);
      continue;
    }
    lastCandidate = stream.pos;
    const verdict = checkCandidate(stream, work, stream.pos);
    if (verdict !== 'reject') return { inStep: verdict === 'accept', at: stream.pos };
    state = 0;
  }
  // No candidate passed: pdf.js goes back to the last one it tried.
  return { inStep: true, at: lastCandidate ?? image.content.length };
}

// inlineStreamSkipEI after its marker: the first "EI" and one byte more.
function skipToEI(stream: ByteStream): InlineImageEnd {
  let state = 0;
  for (let byte = getByte(stream); byte !== -1; byte = getByte(stream)) {
    if (state === 2) return { inStep: true, at: stream.pos };
    state = nextEIState(state, byte);
  }
  return { inStep: true, at: stream.pos };
}

// The byte findASCII85 and findASCIIHex stop at, then inlineStreamSkipEI;
// without it pdf.js falls back to the default finder from the start.
function findMarkedEnd(image: InlineImageData, work: ImageEndWork, marker: number): InlineImageEnd {
  const found = image.content.indexOf(marker, image.start);
  if (found === -1) return findDefaultEnd(image, work);
  return skipToEI({ bytes: image.content, pos: found + 1 });
}

// JPEG markers whose segment length findDCTDecodeInlineStreamEnd skips.
const DCT_SEGMENTS: ReadonlySet<number> = new Set([
  0xc0, 0xc1, 0xc2, 0xc3, 0xc5, 0xc6, 0xc7, 0xc9, 0xca, 0xcb, 0xcd, 0xce, 0xcf, 0xc4, 0xcc, 0xda, 0xdb, 0xdc, 0xdd, 0xde, 0xdf,
  0xe0, 0xe1, 0xe2, 0xe3, 0xe4, 0xe5, 0xe6, 0xe7, 0xe8, 0xe9, 0xea, 0xeb, 0xec, 0xed, 0xee, 0xef, 0xfe,
]);

// One marker after 0xFF: whether it is the end of image.
function readDCTMarker(stream: ByteStream): boolean {
  const marker = getByte(stream);
  if (marker === 0xd9) return true;
  if (marker === 0xff) stream.pos -= 1;
  else if (DCT_SEGMENTS.has(marker)) {
    const length = getUint16(stream);
    stream.pos += length > 2 ? length - 2 : -2;
  }
  return false;
}

// findDCTDecodeInlineStreamEnd, whose segment skips can step back: a
// segment marker in the last two bytes loops in pdf.js, so the walk is
// charged to the work budget and lost when it runs out.
function findDCTEnd(image: InlineImageData, work: ImageEndWork): InlineImageEnd {
  const stream: ByteStream = { bytes: image.content, pos: image.start };
  for (let byte = getByte(stream); byte !== -1; byte = getByte(stream)) {
    work.budget -= 1;
    if (work.budget < 0) return { inStep: false, at: image.start };
    if (byte === 0xff && readDCTMarker(stream)) return skipToEI(stream);
  }
  return findDefaultEnd(image, work);
}

type EndFinder = (image: InlineImageData, work: ImageEndWork) => InlineImageEnd;
const findA85End: EndFinder = (image, work) => findMarkedEnd(image, work, TILDE);
const findAHxEnd: EndFinder = (image, work) => findMarkedEnd(image, work, GREATER_THAN);
// makeInlineImage's switch on the first filter's name; any other name
// (or none) takes the default finder.
const END_FINDERS: ReadonlyMap<string, EndFinder> = new Map([
  ['DCT', findDCTEnd], ['DCTDecode', findDCTEnd], ['A85', findA85End], ['ASCII85Decode', findA85End], ['AHx', findAHxEnd], ['ASCIIHexDecode', findAHxEnd],
]);

export function findInlineImageEnd(image: InlineImageData, work: ImageEndWork): InlineImageEnd {
  const finder = image.filter === undefined ? undefined : END_FINDERS.get(image.filter);
  return (finder ?? findDefaultEnd)(image, work);
}
