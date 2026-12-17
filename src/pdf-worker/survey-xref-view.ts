// The end of the streaming survey: the cross-reference view a viewer
// builds (the chain of sections from the last startxref, newest entry
// first), checked against what the pass read. Every in-use entry must
// point at the object it names, every object stream entry must name the
// object at its index, and every current stream with an indirect /Length
// must end where that length says. If any check fails, the file is one a
// viewer might repair, and so read differently from us: the full rewrite.
import { inflateBounded } from '@/pdf-worker/decode-stream-bounded';
import {
  createCompleteCursor, isArrayValue, isDictValue, isNameValue, isRefValue, PDF_TOO_COMPLEX, readPDFValue, readWord, type PDFDictValue, type PDFValue,
} from '@/pdf-worker/read-pdf-object';
import type { RewriteReason } from '@/pdf-worker/pdf-worker-contract';
import { SURVEY_CAPS, type SurveyObject, type SurveyPass, type SurveyStream, type XrefRow, type XrefTable } from '@/pdf-worker/survey-pdf-stream';

const MAX_SECTIONS = 32;
const STARTXREF_WINDOW = 1024;
const MAX_OBJECT_STREAM_BYTES = 4 * 1024 * 1024;
const MAX_OBJECT_STREAMS_BYTES = 16 * 1024 * 1024;
const MAX_XREF_STREAM_BYTES = 16 * 1024 * 1024;

export type XrefView = {
  readonly size: number;
  readonly startxref: number;
  readonly lastKind: 'table' | 'stream';
  // Newest first.
  readonly trailers: readonly PDFDictValue[];
  readonly nextObject: number;
  readonly resolve: (num: number) => { readonly gen: number; readonly value: PDFValue; readonly stream: SurveyStream | null } | null;
};

export type ViewResult = { readonly view: XrefView } | { readonly reason: RewriteReason };

const VIEW_REFUSED = Symbol('view-refused');
type Refusal = { readonly [VIEW_REFUSED]: RewriteReason };

function refuse(reason: RewriteReason): never {
  const refusal: Refusal = { [VIEW_REFUSED]: reason };
  // eslint-disable-next-line @typescript-eslint/only-throw-error -- a private sentinel, caught by buildXrefView
  throw refusal;
}

function isRefusal(error: unknown): error is Refusal {
  return typeof error === 'object' && error !== null && VIEW_REFUSED in error;
}

function readNumber(dict: PDFDictValue, key: string, fallback: number): number {
  const value = dict.entries.get(key);
  return typeof value === 'number' && Number.isInteger(value) && value >= 0 ? value : fallback;
}

// A key of a cross-reference section or its parameters, read strictly
// (verify-23, V23-2): absent, or a direct non-negative integer. Anything
// else is a key some viewer reads another way, so it is never defaulted.
function readStrictCount(dict: PDFDictValue, key: string): number | undefined {
  const value = dict.entries.get(key);
  if (value === undefined) return undefined;
  if (typeof value !== 'number' || !Number.isInteger(value) || value < 0) return refuse('broken_structure');
  return value;
}

function readNumbers(value: PDFValue | undefined): number[] | null {
  if (!isArrayValue(value) || !value.every((entry) => typeof entry === 'number' && Number.isInteger(entry) && entry >= 0)) return null;
  return value.filter((entry) => typeof entry === 'number');
}

function decodeFlate(stream: SurveyStream, cap: number): Uint8Array {
  if (stream.data === null) refuse('too_complex');
  const filter = stream.dict.entries.get('Filter');
  const filters = isArrayValue(filter) ? filter : [filter];
  if (filter === undefined) return stream.data;
  if (filters.length !== 1 || !isNameValue(filters[0], 'FlateDecode')) refuse('unsupported_filter');
  try {
    return inflateBounded(stream.data, cap);
  } catch {
    return refuse('broken_structure');
  }
}

function paeth(left: number, up: number, upLeft: number): number {
  const estimate = left + up - upLeft;
  const toLeft = Math.abs(estimate - left);
  const toUp = Math.abs(estimate - up);
  const toUpLeft = Math.abs(estimate - upLeft);
  if (toLeft <= toUp && toLeft <= toUpLeft) return left;
  return toUp <= toUpLeft ? up : upLeft;
}

function unpredictByte(kind: number, raw: number, neighbors: { readonly left: number; readonly up: number; readonly upLeft: number }): number {
  if (kind === 1) return raw + neighbors.left;
  if (kind === 2) return raw + neighbors.up;
  if (kind === 3) return raw + ((neighbors.left + neighbors.up) >> 1);
  if (kind === 4) return raw + paeth(neighbors.left, neighbors.up, neighbors.upLeft);
  return raw;
}

function unpredictRow(out: Uint8Array, at: { readonly bytes: Uint8Array; readonly row: number; readonly columns: number }): void {
  const { bytes, row, columns } = at;
  const kind = bytes[row * (columns + 1)] ?? 0;
  const above = (column: number): number => (row > 0 && column >= 0 ? (out[(row - 1) * columns + column] ?? 0) : 0);
  for (let column = 0; column < columns; column += 1) {
    const neighbors = { left: column > 0 ? (out[row * columns + column - 1] ?? 0) : 0, up: above(column), upLeft: column > 0 ? above(column - 1) : 0 };
    out[row * columns + column] = unpredictByte(kind, bytes[row * (columns + 1) + 1 + column] ?? 0, neighbors) & 0xff;
  }
}

function checkParameter(parameters: PDFDictValue, key: string, at: { readonly fallback: number; readonly required: number }): void {
  if ((readStrictCount(parameters, key) ?? at.fallback) !== at.required) refuse('broken_structure');
}

// The predictor of an xref stream's parameters, read strictly: one
// colour of 8 bits, and for a PNG predictor exactly one row of the table
// to a row of pixels.
function readPredictor(parameters: PDFValue | undefined, rowWidth: number): number {
  if (parameters === undefined) return 1;
  if (!isDictValue(parameters)) return refuse('broken_structure');
  const predictor = readStrictCount(parameters, 'Predictor') ?? 1;
  readStrictCount(parameters, 'Columns');
  checkParameter(parameters, 'Colors', { fallback: 1, required: 1 });
  checkParameter(parameters, 'BitsPerComponent', { fallback: 8, required: 8 });
  if (predictor === 1) return predictor;
  if (predictor < 10) return refuse('unsupported_filter');
  checkParameter(parameters, 'Columns', { fallback: 1, required: rowWidth });
  return predictor;
}

// PNG predictors (one byte a pixel), as cross-reference streams use them.
function unpredict(bytes: Uint8Array, at: { readonly parameters: PDFValue | undefined; readonly rowWidth: number }): Uint8Array {
  if (readPredictor(at.parameters, at.rowWidth) < 10) return bytes;
  const columns = at.rowWidth;
  const rows = Math.floor(bytes.length / (columns + 1));
  const out = new Uint8Array(rows * columns);
  for (let row = 0; row < rows; row += 1) unpredictRow(out, { bytes, row, columns });
  return out;
}

function readField(bytes: Uint8Array, at: number, width: number): number {
  let value = 0;
  for (let index = 0; index < width; index += 1) value = value * 256 + (bytes[at + index] ?? 0);
  return value;
}

function toRow(fields: readonly [number, number, number]): XrefRow {
  const [type, second, third] = fields;
  if (type === 1) return { type: 1, offset: second, gen: third };
  if (type === 2) return { type: 2, container: second, index: third };
  return { type: 0 };
}

type RowLayout = { readonly bytes: Uint8Array; readonly widths: readonly [number, number, number] };

function readStreamRow(layout: RowLayout, row: number): XrefRow {
  const [typeWidth, secondWidth, thirdWidth] = layout.widths;
  const at = row * (typeWidth + secondWidth + thirdWidth);
  if (at + typeWidth + secondWidth + thirdWidth > layout.bytes.length) refuse('broken_structure');
  const type = typeWidth === 0 ? 1 : readField(layout.bytes, at, typeWidth);
  return toRow([type, readField(layout.bytes, at + typeWidth, secondWidth), readField(layout.bytes, at + typeWidth + secondWidth, thirdWidth)]);
}

// Widths of 0 0 0 make rows of no bytes, so no data bounds their count
// (verify-21, V21-3).
function readWidths(dict: PDFDictValue): readonly [number, number, number] {
  const widths = readNumbers(dict.entries.get('W'));
  if (widths?.length !== 3 || widths.some((width) => width > 8)) return refuse('broken_structure');
  const [typeWidth = 0, secondWidth = 0, thirdWidth = 0] = widths;
  if (secondWidth === 0) refuse('broken_structure');
  return [typeWidth, secondWidth, thirdWidth];
}

// /Size is required in every section (ISO 32000-1, 7.5.5 and 7.5.8.2).
function readSize(trailer: PDFDictValue): number {
  const size = readStrictCount(trailer, 'Size');
  if (size === undefined || size === 0) return refuse('broken_structure');
  return size;
}

// A direct, flat array of non-negative integer pairs, or absent for
// [0 Size]. pdf.js and poppler skip a pair they cannot read and number
// the rows after it from the next one, so any other /Index is refused.
function readIndex(dict: PDFDictValue): number[] {
  const value = dict.entries.get('Index');
  if (value === undefined) return [0, readSize(dict)];
  const index = readNumbers(value);
  if (index === null || index.length === 0 || index.length % 2 !== 0) return refuse('broken_structure');
  return index;
}

// Rows are counted against the cap, all sections together, before any
// is read or its data inflated.
function countRows(index: readonly number[], rowBudget: { remaining: number }): number {
  let total = 0;
  for (let pair = 1; pair < index.length; pair += 2) total += index[pair] ?? 0;
  rowBudget.remaining -= total;
  if (rowBudget.remaining < 0) refuse('too_complex');
  return total;
}

function readXrefStream(object: SurveyObject, rowBudget: { remaining: number }): XrefTable {
  const stream = object.stream;
  if (stream === null || !isNameValue(stream.dict.entries.get('Type'), 'XRef')) return refuse('broken_structure');
  const { dict } = stream;
  const widths = readWidths(dict);
  const index = readIndex(dict);
  const total = countRows(index, rowBudget);
  const rowWidth = widths[0] + widths[1] + widths[2];
  // Room for a PNG predictor's byte a row, and a little slack.
  const decodedCap = Math.min(MAX_XREF_STREAM_BYTES, (total + 1) * (rowWidth + 1) + 1024);
  const layout: RowLayout = { bytes: unpredict(decodeFlate(stream, decodedCap), { parameters: dict.entries.get('DecodeParms'), rowWidth }), widths };
  const rows = new Map<number, XrefRow>();
  let row = 0;
  for (let pair = 0; pair + 1 < index.length; pair += 2) {
    const first = index[pair] ?? 0;
    for (let count = 0; count < (index[pair + 1] ?? 0); count += 1, row += 1) {
      if (rows.has(first + count)) refuse('broken_structure');
      rows.set(first + count, readStreamRow(layout, row));
    }
  }
  return { rows, trailer: dict };
}

type Section = XrefTable & { readonly kind: 'table' | 'stream' };

function readSection(pass: SurveyPass, at: { readonly offset: number; readonly rowBudget: { remaining: number } }): Section {
  const table = pass.tables.get(at.offset);
  if (table !== undefined) {
    countRows([0, table.rows.size], at.rowBudget);
    return { ...table, kind: 'table' };
  }
  const object = pass.objects.get(at.offset);
  if (object === undefined) return refuse('broken_structure');
  return { ...readXrefStream(object, at.rowBudget), kind: 'stream' };
}

// Every row inside its section's /Size, an older section's /Size no
// larger than a newer one's, and every /Root a reference, the newest
// trailer's present.
function checkTrailers(sections: readonly Section[]): void {
  let newer = Number.POSITIVE_INFINITY;
  for (const [position, section] of sections.entries()) {
    const size = readSize(section.trailer);
    if (size > newer || [...section.rows.keys()].some((num) => num >= size)) refuse('broken_structure');
    newer = size;
    const root = section.trailer.entries.get('Root');
    if ((root !== undefined || position === 0) && !isRefValue(root)) refuse('broken_structure');
  }
}

// A /Prev that is present is a direct non-negative integer: poppler
// follows a reference as an offset (verify-23, V23-2).
function readPrevious(trailer: PDFDictValue): number | null {
  return readStrictCount(trailer, 'Prev') ?? null;
}

function readChain(pass: SurveyPass): Section[] {
  const start = pass.startxref;
  if (start === null || pass.size - start.keywordOffset > STARTXREF_WINDOW) return refuse('broken_structure');
  const sections: Section[] = [];
  const seen = new Set<number>();
  const rowBudget = { remaining: SURVEY_CAPS.objects };
  for (let offset: number | null = start.value; offset !== null;) {
    if (seen.has(offset) || seen.size >= MAX_SECTIONS) refuse('broken_structure');
    seen.add(offset);
    const section = readSection(pass, { offset, rowBudget });
    if (section.trailer.entries.has('XRefStm')) refuse('hybrid_xref');
    sections.push(section);
    offset = readPrevious(section.trailer);
  }
  checkTrailers(sections);
  return sections;
}

function mergeRows(sections: readonly Section[]): Map<number, XrefRow> {
  const rows = new Map<number, XrefRow>();
  for (const section of sections) {
    for (const [num, row] of section.rows) if (!rows.has(num)) rows.set(num, row);
  }
  return rows;
}

type ObjectStream = { readonly bytes: Uint8Array; readonly pairs: readonly (readonly [number, number])[] };

function readObjectStream(stream: SurveyStream, at: { readonly onName: (name: string) => void; readonly budget: { remaining: number } }): ObjectStream {
  const bytes = decodeFlate(stream, MAX_OBJECT_STREAM_BYTES);
  const count = readNumber(stream.dict, 'N', -1);
  const first = readNumber(stream.dict, 'First', -1);
  if (count < 0 || first < 0 || count > 100_000) refuse('broken_structure');
  const cursor = createCompleteCursor(bytes, at.onName, at.budget);
  const pairs: [number, number][] = [];
  try {
    for (let index = 0; index < count; index += 1) pairs.push([Number(readWord(cursor)), first + Number(readWord(cursor))]);
    // Every object in it is read once, so its names are checked.
    for (const [, position] of pairs) readPDFValue({ ...cursor, position, depth: 0 });
  } catch (error) {
    refuse(error === PDF_TOO_COMPLEX ? 'too_complex' : 'broken_structure');
  }
  if (pairs.some(([num, at]) => !Number.isInteger(num) || !Number.isInteger(at) || at >= bytes.length)) refuse('broken_structure');
  return { bytes, pairs };
}

// Every object stream in the file, current or not, so no revision hides
// active content from the name check.
function readObjectStreams(pass: SurveyPass, onName: (name: string) => void): Map<number, ObjectStream> {
  const streams = new Map<number, ObjectStream>();
  let total = 0;
  for (const [offset, object] of pass.objects) {
    if (object.stream === null || !isNameValue(object.stream.dict.entries.get('Type'), 'ObjStm')) continue;
    const read = readObjectStream(object.stream, { onName, budget: pass.budget });
    total += read.bytes.length;
    if (total > MAX_OBJECT_STREAMS_BYTES) refuse('too_complex');
    streams.set(offset, read);
  }
  return streams;
}

function checkLength(object: SurveyObject, resolveValue: (num: number) => PDFValue | undefined): void {
  const lengthRef = object.stream?.lengthRef ?? null;
  if (object.stream === null || lengthRef === null) return;
  const length = resolveValue(lengthRef.num);
  if (length !== object.stream.length && length !== object.stream.lengthWithEOL) refuse('broken_structure');
}

function createResolver(pass: SurveyPass, rows: ReadonlyMap<number, XrefRow>, streams: ReadonlyMap<number, ObjectStream>): XrefView['resolve'] {
  const resolve: XrefView['resolve'] = (num) => {
    const row = rows.get(num);
    if (row === undefined || row.type === 0) return null;
    if (row.type === 1) {
      const object = pass.objects.get(row.offset);
      return object === undefined ? null : { gen: object.gen, value: object.value, stream: object.stream };
    }
    const container = rows.get(row.container);
    const objectStream = container?.type === 1 ? streams.get(container.offset) : undefined;
    const pair = objectStream?.pairs[row.index];
    if (objectStream === undefined || pair === undefined) return null;
    return { gen: 0, value: readPDFValue({ ...createCompleteCursor(objectStream.bytes), position: pair[1] }), stream: null };
  };
  return resolve;
}

function checkRow(pass: SurveyPass, num: number, row: XrefRow): void {
  if (row.type === 1) {
    const object = pass.objects.get(row.offset);
    if (object?.num !== num || object.gen !== row.gen) refuse('broken_structure');
    return;
  }
  if (row.type !== 2) return;
  if (row.container === num) refuse('broken_structure');
}

function checkContainers(rows: ReadonlyMap<number, XrefRow>, streams: ReadonlyMap<number, ObjectStream>): void {
  for (const [num, row] of rows) {
    if (row.type !== 2) continue;
    const container = rows.get(row.container);
    const pair = container?.type === 1 ? streams.get(container.offset)?.pairs[row.index] : undefined;
    if (pair?.[0] !== num) refuse('broken_structure');
  }
}

// An object that no cross-reference section names, under a number the
// view resolves elsewhere: a viewer that repairs the file, or pdf-lib,
// may read it instead of ours (verify-08, V8-2). The xref streams
// themselves are found by startxref, not by a row.
function checkShadows(pass: SurveyPass, sections: readonly Section[], rows: ReadonlyMap<number, XrefRow>): void {
  const named = new Set<number>();
  for (const section of sections) for (const row of section.rows.values()) if (row.type === 1) named.add(row.offset);
  for (const [offset, object] of pass.objects) {
    if (named.has(offset) || !rows.has(object.num) || isNameValue(object.stream?.dict.entries.get('Type'), 'XRef')) continue;
    refuse('broken_structure');
  }
}

type ViewParts = { readonly rows: ReadonlyMap<number, XrefRow>; readonly streams: ReadonlyMap<number, ObjectStream>; readonly resolve: XrefView['resolve'] };

function checkView(pass: SurveyPass, { rows, streams, resolve }: ViewParts): void {
  for (const [num, row] of rows) {
    if (num === 0 && row.type !== 1) continue;
    checkRow(pass, num, row);
  }
  checkContainers(rows, streams);
  for (const row of rows.values()) {
    const object = row.type === 1 ? pass.objects.get(row.offset) : undefined;
    if (object !== undefined) checkLength(object, (num) => resolve(num)?.value);
  }
}

export function buildXrefView(pass: SurveyPass, onName: (name: string) => void): ViewResult {
  try {
    const streams = readObjectStreams(pass, onName);
    const sections = readChain(pass);
    const rows = mergeRows(sections);
    const resolve = createResolver(pass, rows, streams);
    checkView(pass, { rows, streams, resolve });
    checkShadows(pass, sections, rows);
    const trailers = sections.map((section) => section.trailer);
    const highest = Math.max(0, ...rows.keys(), ...trailers.map((trailer) => readNumber(trailer, 'Size', 0) - 1));
    const lastKind = sections[0]?.kind ?? 'table';
    return { view: { size: pass.size, startxref: pass.startxref?.value ?? 0, lastKind, trailers, nextObject: highest + 1, resolve } };
  } catch (error) {
    if (isRefusal(error)) return { reason: error[VIEW_REFUSED] };
    return { reason: 'broken_structure' };
  }
}
