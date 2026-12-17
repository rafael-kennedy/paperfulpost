// The streaming survey (plan 0002, Revision: streaming upload and
// incremental stamping). One pass over a caller's PDF as it streams in:
// every top-level object, xref table, trailer and startxref is read where
// it starts; dictionaries are kept, stream data only where analysis may
// need it (not images, font programs, metadata or attachments), the rest
// dropped as it passes. Every name in every dictionary, in any revision
// and in every object stream, is checked against the active-content list.
// Anything this reader and a viewer could read differently sends the file
// to the full rewrite: see survey-xref-view.ts for the end of the pass.
import { createParamError } from '@/errors/app-error';
import { PDF_PARAM, type RewriteReason } from '@/pdf-worker/pdf-worker-contract';
import { createByteQueue, type ByteQueue } from '@/pdf-worker/read-byte-queue';
import {
  isDictValue, isNameValue, isRefValue, malformed, NEED_MORE, PDF_MALFORMED, PDF_TOO_COMPLEX, peekByte, readPDFValue, readWord, skipWhitespace,
  type PDFCursor, type PDFDictValue, type PDFRefValue, type PDFValue,
} from '@/pdf-worker/read-pdf-object';


// Names that execute, embed or fetch something, or mark a signature.
const ACTIVE_NAMES: ReadonlyMap<string, RewriteReason> = new Map([
  ...['JavaScript', 'JS', 'OpenAction', 'AA', 'Launch', 'SubmitForm', 'ImportData', 'GoToR', 'GoToE', 'Rendition', 'Movie', 'Sound', 'RichMedia',
    'EmbeddedFile', 'EmbeddedFiles', 'FileAttachment', 'XFA', 'Collection', 'PS', 'Ref', 'OPI'].map((name): [string, RewriteReason] => [name, 'active_content']),
  ...['ByteRange', 'Perms', 'Sig'].map((name): [string, RewriteReason] => [name, 'signature']),
  ['Encrypt', 'encrypted'],
]);
// Keys of a stream dictionary that name data outside the file.
const EXTERNAL_STREAM_KEYS = ['F', 'FFilter', 'FDecodeParms'] as const;
// Streams whose data analysis never reads.
const SKIPPED_TYPES = new Set(['Metadata', 'EmbeddedFile']);
const SKIPPED_SUBTYPES = new Set(['Image', 'Type1C', 'CIDFontType0C', 'OpenType']);
const FONT_PROGRAM_KEYS = ['Length1', 'Length2', 'Length3'] as const;

// Adds the reason for any name on the active-content list.
export function createNameCheck(reasons: Set<RewriteReason>): (name: string) => void {
  return (name) => {
    const reason = ACTIVE_NAMES.get(name);
    if (reason !== undefined) reasons.add(reason);
  };
}

export const SURVEY_CAPS = {
  objects: 500_000,
  objectBytes: 1024 * 1024,
  dictionaryBytes: 16 * 1024 * 1024,
  keptStreamBytes: 32 * 1024 * 1024,
  keptStream: 8 * 1024 * 1024,
  xrefSection: 16 * 1024 * 1024,
  // PDF values read in all, object streams included, as inspectPDF caps
  // pdf-lib's parsed objects.
  values: 500_000,
} as const;

export type SurveyStream = {
  readonly dict: PDFDictValue;
  // null when the data was dropped as it passed.
  readonly data: Uint8Array | null;
  readonly length: number;
  // With an indirect /Length: the data's length with one end-of-line
  // before endstream counted, which a reader may also take as the data.
  readonly lengthWithEOL: number;
  readonly lengthRef: PDFRefValue | null;
};
export type SurveyObject = { readonly num: number; readonly gen: number; readonly value: PDFValue; readonly stream: SurveyStream | null };
export type XrefRow = { readonly type: 0 } | { readonly type: 1; readonly offset: number; readonly gen: number } | { readonly type: 2; readonly container: number; readonly index: number };
export type XrefTable = { readonly rows: ReadonlyMap<number, XrefRow>; readonly trailer: PDFDictValue };

// What one pass collected: objects by the offset they start at, xref
// tables by theirs, and the last startxref.
export type SurveyPass = {
  readonly size: number;
  readonly objects: ReadonlyMap<number, SurveyObject>;
  readonly tables: ReadonlyMap<number, XrefTable>;
  readonly startxref: { readonly value: number; readonly keywordOffset: number } | null;
  readonly reasons: Set<RewriteReason>;
  readonly budget: { remaining: number };
};

type PassState = {
  readonly queue: ByteQueue;
  readonly objects: Map<number, SurveyObject>;
  readonly tables: Map<number, XrefTable>;
  readonly reasons: Set<RewriteReason>;
  readonly onName: (name: string) => void;
  readonly budget: { remaining: number };
  startxref: { value: number; keywordOffset: number } | null;
  dictionaryBytes: number;
  keptBytes: number;
  tableRows: number;
};

const BROKEN = Symbol('broken');
function broken(): never {
  // eslint-disable-next-line @typescript-eslint/only-throw-error -- a private sentinel, caught by surveyPass
  throw BROKEN;
}

function tooComplex(state: PassState): never {
  state.reasons.add('too_complex');
  return broken();
}

// Parses one item at the queue's position: first over the chunk at hand,
// and while it needs more, over twice as many joined bytes, up to
// maxBytes. Each retry costs at most what was read before it, so an item
// costs a small multiple of its size whatever the chunks.
async function parseItem<T>(state: PassState, parse: (cursor: PDFCursor) => T, maxBytes: number): Promise<T> {
  const before = state.budget.remaining;
  for (;;) {
    const cursor = state.queue.cursor(state.onName, state.budget);
    try {
      const parsed = parse(cursor);
      // The chunk may hold far more than the cap.
      if (cursor.position > maxBytes) tooComplex(state);
      state.queue.advance(cursor.position);
      return parsed;
    } catch (error) {
      if (error === PDF_TOO_COMPLEX) tooComplex(state);
      if (error !== NEED_MORE) throw error;
      // A retry reads the same values again.
      state.budget.remaining = before;
      if (cursor.bytes.length > maxBytes) tooComplex(state);
      await state.queue.gather(Math.max(4096, cursor.bytes.length * 2));
    }
  }
}

function readInteger(cursor: PDFCursor): number {
  const word = readWord(cursor);
  if (!/^\d{1,10}$/u.test(word)) malformed();
  return Number(word);
}

type ObjectHead = { readonly num: number; readonly gen: number; readonly value: PDFValue; readonly hasStream: boolean; readonly bytes: number };

function readObjectHead(cursor: PDFCursor): ObjectHead {
  const num = readInteger(cursor);
  const gen = readInteger(cursor);
  if (readWord(cursor) !== 'obj') malformed();
  const value = readPDFValue(cursor);
  const next = readWord(cursor);
  if (next === 'endobj') return { num, gen, value, hasStream: false, bytes: cursor.position };
  if (next !== 'stream' || !isDictValue(value)) return malformed();
  // The data starts after CR LF or LF (or a lone CR, which pdf.js takes).
  if (peekByte(cursor) === 0x0d) cursor.position += 1;
  if (peekByte(cursor) === 0x0a) cursor.position += 1;
  return { num, gen, value, hasStream: true, bytes: cursor.position };
}

function checkStreamDict(state: PassState, dict: PDFDictValue): void {
  if (EXTERNAL_STREAM_KEYS.some((key) => dict.entries.has(key))) state.reasons.add('external_data');
}

function isAnalysisStream(dict: PDFDictValue): boolean {
  const type = dict.entries.get('Type');
  const subtype = dict.entries.get('Subtype');
  if (isNameValue(type) && SKIPPED_TYPES.has(type.name)) return false;
  if (isNameValue(subtype) && SKIPPED_SUBTYPES.has(subtype.name)) return false;
  return !FONT_PROGRAM_KEYS.some((key) => dict.entries.has(key));
}

function keepLimit(state: PassState, dict: PDFDictValue): number {
  if (!isAnalysisStream(dict)) return 0;
  return Math.min(SURVEY_CAPS.keptStream, SURVEY_CAPS.keptStreamBytes - state.keptBytes);
}

const ENDSTREAM = new TextEncoder().encode('endstream');

function readStreamEnd(cursor: PDFCursor): boolean {
  return readWord(cursor) === 'endstream' && readWord(cursor) === 'endobj';
}

// The end of line before endstream, from the data's last two bytes, which
// the queue reports even for data it dropped: an indirect /Length of a
// font program or image counts its data without it.
function countEOL(end: Uint8Array): number {
  const last = end[end.length - 1];
  if (last === 0x0a) return end.length >= 2 && end[end.length - 2] === 0x0d ? 2 : 1;
  return last === 0x0d ? 1 : 0;
}

// Data of a stream with a direct /Length: read or skipped, then endstream.
async function readSizedData(state: PassState, length: number, limit: number): Promise<Uint8Array | null> {
  if (length <= limit) return state.queue.take(length);
  await state.queue.skip(length);
  return null;
}

async function readDirectData(state: PassState, at: { readonly dict: PDFDictValue; readonly length: number; readonly limit: number }): Promise<SurveyStream> {
  const { length } = at;
  if (!Number.isInteger(length) || length < 0) broken();
  const kept = await readSizedData(state, length, at.limit);
  if (kept !== null && kept.length !== length) broken();
  if (!(await parseItem(state, readStreamEnd, 64))) broken();
  return { dict: at.dict, data: kept, length, lengthWithEOL: length, lengthRef: null };
}

async function readStreamData(state: PassState, dict: PDFDictValue): Promise<SurveyStream> {
  const length = dict.entries.get('Length');
  const limit = keepLimit(state, dict);
  if (typeof length === 'number') return readDirectData(state, { dict, length, limit });
  if (!isRefValue(length)) return broken();
  const found = await state.queue.readUntil(ENDSTREAM, limit);
  if (found === null) return broken();
  if (!(await parseItem(state, readStreamEnd, 64))) broken();
  const kept = found.bytes !== null && found.length <= limit ? found.bytes : null;
  const trimmed = found.length - countEOL(found.end);
  return { dict, data: kept?.subarray(0, trimmed) ?? null, length: trimmed, lengthWithEOL: found.length, lengthRef: length };
}

async function readObject(state: PassState): Promise<void> {
  const offset = state.queue.offset();
  const head = await parseItem(state, readObjectHead, SURVEY_CAPS.objectBytes);
  state.dictionaryBytes += head.bytes;
  if (state.dictionaryBytes > SURVEY_CAPS.dictionaryBytes || state.objects.size >= SURVEY_CAPS.objects) tooComplex(state);
  let stream: SurveyStream | null = null;
  if (head.hasStream && isDictValue(head.value)) {
    checkStreamDict(state, head.value);
    stream = await readStreamData(state, head.value);
    state.keptBytes += stream.data?.length ?? 0;
  }
  state.objects.set(offset, { num: head.num, gen: head.gen, value: head.value, stream });
}

// A table row is exactly 20 bytes (ISO 32000-1, 7.5.4). Viewers read
// other spellings differently (PDFium only through its repair), so any
// other is a damaged table.
const TABLE_ROW = /^(\d{10}) (\d{5}) ([fn])(?: \r| \n|\r\n)$/u;

function readTableRow(cursor: PDFCursor): XrefRow {
  if (peekByte(cursor, 19) === -1) malformed();
  const match = TABLE_ROW.exec(String.fromCharCode(...cursor.bytes.subarray(cursor.position, cursor.position + 20)));
  if (match === null) return malformed();
  cursor.position += 20;
  return match[3] === 'n' ? { type: 1, offset: Number(match[1]), gen: Number(match[2]) } : { type: 0 };
}

// The end of a subsection header: spaces, then one end of line.
function readLineEnd(cursor: PDFCursor): void {
  while (peekByte(cursor) === 0x20) cursor.position += 1;
  const byte = peekByte(cursor);
  if (byte !== 0x0a && byte !== 0x0d) malformed();
  cursor.position += 1;
  if (byte === 0x0d && peekByte(cursor) === 0x0a) cursor.position += 1;
}

// pdf.js and poppler renumber a subsection "1 N" whose first row is free
// from 0, and PDFium does not (verify-21, V21-2); object 0 in use and a
// number listed twice are read differently too. All are refused.
function readSubsection(cursor: PDFCursor, at: { readonly first: number; readonly rows: Map<number, XrefRow> }): void {
  const count = readInteger(cursor);
  if (at.first + count > SURVEY_CAPS.objects || at.rows.size + count > SURVEY_CAPS.objects) malformed();
  readLineEnd(cursor);
  for (let index = 0; index < count; index += 1) {
    const num = at.first + index;
    const row = readTableRow(cursor);
    if (at.rows.has(num) || (num === 0 && row.type !== 0) || (index === 0 && at.first === 1 && row.type === 0)) malformed();
    at.rows.set(num, row);
  }
}

function readTableRows(cursor: PDFCursor, rows: Map<number, XrefRow>): void {
  for (;;) {
    const word = readWord(cursor);
    if (word === 'trailer') return;
    if (!/^\d{1,7}$/u.test(word)) malformed();
    readSubsection(cursor, { first: Number(word), rows });
  }
}

function readTable(cursor: PDFCursor): XrefTable {
  if (readWord(cursor) !== 'xref') malformed();
  const rows = new Map<number, XrefRow>();
  readTableRows(cursor, rows);
  const trailer = readPDFValue(cursor);
  if (!isDictValue(trailer)) return malformed();
  return { rows, trailer };
}

function readStartxref(cursor: PDFCursor): number {
  if (readWord(cursor) !== 'startxref') malformed();
  return readInteger(cursor);
}

// The next top-level item's first byte, past whitespace and comments, or
// -1 at the end.
function peekItem(cursor: PDFCursor): number {
  skipWhitespace(cursor);
  return peekByte(cursor);
}

function readKeyword(cursor: PDFCursor): string {
  return readWord(cursor);
}

// Rows of every table count against one cap, as an xref stream's do
// (verify-21, V21-3).
function readTableItem(state: PassState, offset: number, table: XrefTable): void {
  state.tableRows += table.rows.size;
  if (state.tableRows > SURVEY_CAPS.objects) tooComplex(state);
  state.tables.set(offset, table);
}

async function readItems(state: PassState): Promise<void> {
  for (;;) {
    const first = await parseItem(state, peekItem, SURVEY_CAPS.objectBytes);
    if (first === -1) return;
    const offset = state.queue.offset();
    if (first >= 0x30 && first <= 0x39) {
      await readObject(state);
      continue;
    }
    const keyword = await parseItem(state, (cursor) => {
      const word = readKeyword(cursor);
      cursor.position = 0;
      return word;
    }, 64);
    if (keyword === 'xref') readTableItem(state, offset, await parseItem(state, readTable, SURVEY_CAPS.xrefSection));
    else if (keyword === 'startxref') state.startxref = { value: await parseItem(state, readStartxref, 64), keywordOffset: offset };
    else broken();
  }
}

const PDF_MAGIC = '%PDF-';

async function checkHeader(queue: ByteQueue): Promise<boolean> {
  await queue.gather(1024 + PDF_MAGIC.length);
  const head = queue.cursor(() => undefined).bytes.subarray(0, 1024 + PDF_MAGIC.length);
  const text = String.fromCharCode(...head);
  const at = text.indexOf(PDF_MAGIC);
  if (at === -1) throw createParamError('ERR_FILE_NOT_PDF', PDF_PARAM);
  return at === 0;
}

// One pass over the body, always to its end (the API's other consumers
// of the same upload read in step with this one).
export async function surveyPass(body: ReadableStream<Uint8Array>, maxBytes: number): Promise<SurveyPass> {
  const reader = body.getReader();
  const queue = createByteQueue(reader, maxBytes);
  const reasons = new Set<RewriteReason>();
  const budget = { remaining: SURVEY_CAPS.values };
  const state: PassState = {
    queue, objects: new Map(), tables: new Map(), reasons, budget, startxref: null, dictionaryBytes: 0, keptBytes: 0, tableRows: 0,
    onName: createNameCheck(reasons),
  };
  try {
    if (!(await checkHeader(queue))) reasons.add('broken_structure');
    else await readItems(state);
  } catch (error) {
    if (error !== BROKEN && error !== PDF_MALFORMED) throw error;
    // A cap reached is reported as such, not as a damaged file.
    if (!reasons.has('too_complex')) reasons.add('broken_structure');
  }
  await queue.drain();
  return { size: queue.offset(), objects: state.objects, tables: state.tables, startxref: state.startxref, reasons, budget };
}
