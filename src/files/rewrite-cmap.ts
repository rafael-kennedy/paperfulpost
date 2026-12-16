// A CMap (a font's /ToUnicode, or a composite font's /Encoding) rewritten
// for the analysis copy (verify-09, V9-1). pdfjs expands every range of a
// CMap into one map entry per code, so one line of a CMap could cost
// seconds and gigabytes. We read the caller's CMap the way pdfjs's parser
// does (parseCMap in pdfjs's cmap.js), keep only its mappings, and write a
// new CMap of hex strings and integers from them, charging every code a
// mapping covers to the document. pdfjs parses only what we wrote, so a
// place where its lexer and ours would read the caller's bytes
// differently cannot hide codes from the charge.
import { CANONICAL_UNBOUNDED, decodeHexString, decodeLiteralString, decodeName } from '@/files/canonicalize-content';
import { readContentToken, skipWhitespace, type ContentToken } from '@/files/read-content-token';

// Codes mapped so far in the document, and the most it may map.
export type CodeBudget = { used: number; readonly cap: number };

// pdfjs merges a built-in CMap named by usecmap into the font's, one entry
// per code. Identity-H has 65,536; pdfjs is given no data for the others,
// so it fails on them, but they are charged the same.
const USECMAP_CODES = 65_536;
// pdfjs refuses a command longer than this.
const MAX_COMMAND_LENGTH = 128;
const INTEGER = /^[+-]?\d{1,15}$/u;
const BUILT_IN_NAME = /^[A-Za-z0-9._-]{1,64}$/u;
type BlockKind = 'codespacerange' | 'bfchar' | 'bfrange' | 'cidchar' | 'cidrange';

const BLOCK_KINDS: readonly BlockKind[] = ['codespacerange', 'bfchar', 'bfrange', 'cidchar', 'cidrange'];
const BEGIN_COMMANDS: ReadonlyMap<string, BlockKind> = new Map(BLOCK_KINDS.map((kind) => [`begin${kind}`, kind]));

type CMapValue =
  | { readonly kind: 'string'; readonly bytes: readonly number[] }
  | { readonly kind: 'integer'; readonly value: number }
  | { readonly kind: 'name'; readonly text: string }
  | { readonly kind: 'command'; readonly text: string }
  | { readonly kind: 'end' };

type CMapParse = {
  readonly content: Uint8Array;
  index: number;
  readonly budget: CodeBudget;
  readonly blocks: { readonly kind: BlockKind; readonly entries: string[] }[];
  vertical: boolean;
  previousName: string | null;
  useCMap: string | null;
};

export type RewrittenCMap = { readonly bytes: Uint8Array; readonly codes: number };

function unbounded(): never {
  // eslint-disable-next-line @typescript-eslint/only-throw-error -- a private sentinel, caught by buildAnalysisCopy
  throw CANONICAL_UNBOUNDED;
}

function readText(content: Uint8Array, token: ContentToken): string {
  if (token.end - token.start > MAX_COMMAND_LENGTH) return '';
  return String.fromCharCode(...content.subarray(token.start, token.end));
}

function toValue(content: Uint8Array, token: ContentToken): CMapValue {
  if (token.kind === 'hex_string') return { kind: 'string', bytes: decodeHexString(content, token) };
  if (token.kind === 'literal_string') return { kind: 'string', bytes: decodeLiteralString(content, token) };
  if (token.kind === 'name') return { kind: 'name', text: token.end - token.start > MAX_COMMAND_LENGTH ? '' : String.fromCharCode(...decodeName(content, token)) };
  const text = readText(content, token);
  if (token.kind === 'regular' && INTEGER.test(text)) return { kind: 'integer', value: Number(text) };
  return { kind: 'command', text };
}

// The next value, comments skipped.
function readValue(parse: CMapParse): CMapValue {
  for (;;) {
    const start = skipWhitespace(parse.content, parse.index);
    if (start >= parse.content.length) {
      parse.index = start;
      return { kind: 'end' };
    }
    const token = readContentToken(parse.content, start);
    parse.index = token.end;
    if (token.kind !== 'comment') return toValue(parse.content, token);
  }
}

function isCommand(value: CMapValue, text: string): boolean {
  return value.kind === 'command' && value.text === text;
}

// pdfjs's strToInt: big-endian, wrapped to 32 bits.
function readCode(bytes: readonly number[]): number {
  let code = 0;
  for (const byte of bytes) code = (code << 8) | byte;
  return code >>> 0;
}

function writeHex(bytes: readonly number[]): string {
  return `<${bytes.map((byte) => byte.toString(16).padStart(2, '0')).join('')}>`;
}

function writeValue(value: CMapValue): string {
  if (value.kind === 'string') return writeHex(value.bytes);
  if (value.kind === 'integer') return String(value.value);
  return '<>';
}

function charge(parse: CMapParse, codes: number): void {
  parse.budget.used += Math.max(0, codes);
  if (parse.budget.used > parse.budget.cap) unbounded();
}

function addEntry(parse: CMapParse, kind: BlockKind, entry: string): void {
  const last = parse.blocks.at(-1);
  if (last?.kind === kind) last.entries.push(entry);
  else parse.blocks.push({ kind, entries: [entry] });
}

// Each block parser returns at its end command, or after the first value
// pdfjs would refuse there: pdfjs throws, and its outer loop goes on after
// that value, as ours does.
function parseCodespaceRange(parse: CMapParse): void {
  for (;;) {
    const low = readValue(parse);
    if (low.kind !== 'string') return;
    const high = readValue(parse);
    if (high.kind !== 'string') return;
    addEntry(parse, 'codespacerange', `${writeHex(low.bytes)} ${writeHex(high.bytes)}`);
  }
}

function parseBfChar(parse: CMapParse): void {
  for (;;) {
    const source = readValue(parse);
    if (source.kind !== 'string') return;
    const target = readValue(parse);
    if (target.kind !== 'string') return;
    charge(parse, 1);
    addEntry(parse, 'bfchar', `${writeHex(source.bytes)} ${writeHex(target.bytes)}`);
  }
}

function parseCidChar(parse: CMapParse): void {
  for (;;) {
    const source = readValue(parse);
    if (source.kind !== 'string') return;
    const target = readValue(parse);
    if (target.kind !== 'integer') return;
    charge(parse, 1);
    addEntry(parse, 'cidchar', `${writeHex(source.bytes)} ${String(target.value)}`);
  }
}

function parseCidRange(parse: CMapParse): void {
  for (;;) {
    const low = readValue(parse);
    if (low.kind !== 'string') return;
    const high = readValue(parse);
    if (high.kind !== 'string') return;
    const target = readValue(parse);
    if (target.kind !== 'integer') return;
    charge(parse, readCode(high.bytes) - readCode(low.bytes) + 1);
    addEntry(parse, 'cidrange', `${writeHex(low.bytes)} ${writeHex(high.bytes)} ${String(target.value)}`);
  }
}

// The values of a bfrange's array, up to "]". pdfjs maps one code to
// each; a value that is neither a string nor an integer maps to nothing.
function readArray(parse: CMapParse): CMapValue[] {
  const values: CMapValue[] = [];
  for (let value = readValue(parse); value.kind !== 'end' && !isCommand(value, ']'); value = readValue(parse)) values.push(value);
  return values;
}

function parseBfRange(parse: CMapParse): void {
  for (;;) {
    const low = readValue(parse);
    if (low.kind !== 'string') return;
    const high = readValue(parse);
    if (high.kind !== 'string') return;
    const range = `${writeHex(low.bytes)} ${writeHex(high.bytes)}`;
    const count = readCode(high.bytes) - readCode(low.bytes) + 1;
    const target = readValue(parse);
    if (target.kind === 'string' || target.kind === 'integer') {
      charge(parse, count);
      addEntry(parse, 'bfrange', `${range} ${writeValue(target)}`);
    } else if (isCommand(target, '[')) {
      const values = readArray(parse);
      charge(parse, Math.min(count, values.length));
      addEntry(parse, 'bfrange', `${range} [${values.map(writeValue).join(' ')}]`);
    } else {
      return;
    }
  }
}

const BLOCK_PARSERS: Readonly<Record<BlockKind, (parse: CMapParse) => void>> = {
  codespacerange: parseCodespaceRange, bfchar: parseBfChar, bfrange: parseBfRange, cidchar: parseCidChar, cidrange: parseCidRange,
};

function readName(parse: CMapParse, name: string): void {
  if (name === 'WMode') {
    const mode = readValue(parse);
    if (mode.kind === 'integer') parse.vertical = mode.value !== 0;
  } else if (name === 'CMapName') {
    readValue(parse);
  }
  parse.previousName = name;
}

// The commands pdfjs acts on; false at endcmap, where it stops.
function readCommand(parse: CMapParse, command: string): boolean {
  if (command === 'endcmap') return false;
  if (command === 'usecmap' && parse.previousName !== null) parse.useCMap = parse.previousName;
  const kind = BEGIN_COMMANDS.get(command);
  if (kind !== undefined) BLOCK_PARSERS[kind](parse);
  return true;
}

function writeCMap(parse: CMapParse): string {
  const lines = ['/CIDInit /ProcSet findresource begin', '12 dict begin', 'begincmap'];
  if (parse.vertical) lines.push('/WMode 1 def');
  if (parse.useCMap !== null) lines.push(`/${parse.useCMap} usecmap`);
  for (const block of parse.blocks) lines.push(`${String(block.entries.length)} begin${block.kind}`, ...block.entries, `end${block.kind}`);
  lines.push('endcmap', 'end', 'end');
  return lines.join('\n');
}

// The CMap in content, decoded, rewritten. Throws once the document's
// mapped codes pass the budget's cap.
export function rewriteCMap(content: Uint8Array, budget: CodeBudget): RewrittenCMap {
  const parse: CMapParse = { content, index: 0, budget, blocks: [], vertical: false, previousName: null, useCMap: null };
  const before = budget.used;
  for (let value = readValue(parse); value.kind !== 'end'; value = readValue(parse)) {
    if (value.kind === 'name') readName(parse, value.text);
    else if (value.kind === 'command' && !readCommand(parse, value.text)) break;
  }
  // Only a plain name is kept: pdfjs knows no other.
  if (parse.useCMap !== null && !BUILT_IN_NAME.test(parse.useCMap)) parse.useCMap = null;
  if (parse.useCMap !== null) charge(parse, USECMAP_CODES);
  const text = writeCMap(parse);
  return { bytes: Uint8Array.from(text, (character) => character.charCodeAt(0)), codes: budget.used - before };
}
