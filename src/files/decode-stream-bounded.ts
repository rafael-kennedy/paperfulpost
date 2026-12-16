// The one decoder for streams of a caller's PDF (verify-09 follow-up).
// pdf-lib's own Flate decoder accepts data that zlib and pako reject, such
// as a back-reference before the start of the output, which it reads as
// zeros, and it inflates a whole deflate block before returning any of
// it. So a few hundred kilobytes it accepts can become gigabytes before a
// slice-by-slice cap sees the first byte. Here FlateDecode is inflated by
// pako, which hands output over in 64 KiB chunks, under a cap, and a body
// pako reports broken before its end is refused; only a checksum mismatch
// at the very end passes, since the data before it decoded cleanly. The
// other filters pdf-lib knows (LZW, ASCII85, ASCIIHex, RunLength) produce
// a bounded block per read, so pdf-lib decodes them, one filter at a time
// and in slices. Damaged files are refused (plan 0002, Deviations,
// "Strict Flate"): the caller can re-save the file.
import { constants, Inflate } from 'pako';
import { decodePDFRawStream, PDFArray, PDFDict, PDFName, PDFRawStream, type PDFContext, type PDFObject } from 'pdf-lib';

export const STREAM_REFUSED = Symbol('stream-refused');

type Filter = { readonly name: PDFName; readonly parameters: PDFObject | undefined; readonly context: PDFContext };

const FLATE_DECODE = PDFName.of('FlateDecode');
const DECODE_SLICE = 64 * 1024;
// A stage before the last may hold up to this many times the cap: ASCII
// hex doubles its data, and the last stage bounds the result anyway.
const INTERMEDIATE_FACTOR = 2;

function refuse(): never {
  // eslint-disable-next-line @typescript-eslint/only-throw-error -- a private sentinel, caught by the callers of decodeStreamBounded
  throw STREAM_REFUSED;
}

// Whether pako stopped on broken data rather than at the end of the zlib
// data or of the input. A truncated body (Z_BUF_ERROR once the input is
// finished) is not an error: pako, like pdf-lib, yields what it decoded.
export function isRefusedInflate(inflator: Inflate): boolean {
  if (inflator.err === constants.Z_OK || inflator.err === constants.Z_STREAM_END || inflator.err === constants.Z_BUF_ERROR) return false;
  return !(inflator.err === constants.Z_DATA_ERROR && inflator.msg === 'incorrect data check');
}

function joinChunks(chunks: readonly Uint8Array[], length: number): Uint8Array {
  const joined = new Uint8Array(length);
  let offset = 0;
  for (const chunk of chunks) {
    joined.set(chunk, offset);
    offset += chunk.length;
  }
  return joined;
}

function inflateBounded(input: Uint8Array, maxBytes: number): Uint8Array {
  const chunks: Uint8Array[] = [];
  let length = 0;
  const inflator = new Inflate();
  inflator.onData = (chunk: Uint8Array) => {
    length += chunk.length;
    // pako calls onData synchronously, so this ends the push at once.
    if (length > maxBytes) refuse();
    // pako may reuse its output buffer for the next chunk.
    chunks.push(chunk.slice());
  };
  inflator.push(input, true);
  if (isRefusedInflate(inflator)) refuse();
  return joinChunks(chunks, length);
}

function decodeOneFilter(filter: Filter, input: Uint8Array, maxBytes: number): Uint8Array {
  if (filter.name === FLATE_DECODE) return inflateBounded(input, maxBytes);
  const single = PDFRawStream.of(filter.context.obj({}), input);
  single.dict.set(PDFName.of('Filter'), filter.name);
  if (filter.parameters !== undefined) single.dict.set(PDFName.of('DecodeParms'), filter.parameters);
  const decoder = decodePDFRawStream(single);
  const chunks: Uint8Array[] = [];
  let length = 0;
  for (let chunk = decoder.getBytes(DECODE_SLICE); chunk.length > 0; chunk = decoder.getBytes(DECODE_SLICE)) {
    length += chunk.length;
    if (length > maxBytes) refuse();
    chunks.push(new Uint8Array(chunk));
  }
  return joinChunks(chunks, length);
}

// The filters pdf-lib's decodePDFRawStream would apply, in its order and
// with its parameters; anything else is refused.
function listFilters(stream: PDFRawStream): readonly Filter[] {
  const filter = stream.dict.lookup(PDFName.of('Filter'));
  const parameters = stream.dict.lookup(PDFName.of('DecodeParms'));
  const context = stream.dict.context;
  if (filter === undefined) return [];
  if (filter instanceof PDFName) return [{ name: filter, parameters, context }];
  if (!(filter instanceof PDFArray)) refuse();
  return filter.asArray().map((_, index) => {
    const name = filter.lookup(index);
    if (!(name instanceof PDFName)) refuse();
    const entry = parameters instanceof PDFArray ? parameters.lookup(index) : undefined;
    return { name, parameters: entry instanceof PDFDict ? entry : undefined, context };
  });
}

// A stream's decoded bytes, at most maxBytes; throws STREAM_REFUSED past
// it, on broken Flate data, or on a filter list pdf-lib could not read.
// A filter pdf-lib does not know throws its own error.
export function decodeStreamBounded(stream: PDFRawStream, maxBytes: number): Uint8Array {
  const filters = listFilters(stream);
  let decoded = stream.contents;
  filters.forEach((filter, index) => {
    const cap = index === filters.length - 1 ? maxBytes : INTERMEDIATE_FACTOR * maxBytes;
    decoded = decodeOneFilter(filter, decoded, cap);
  });
  if (decoded.length > maxBytes) refuse();
  return decoded;
}
