// What a caller may pass as `file` (api.md, Hello world): a file_ ID or an
// https URL (sent as JSON), or the PDF itself, which is streamed as
// multipart so a 100 MB file is never held whole (plan 0002, Revision:
// streaming upload). Nothing here reads a whole stream into memory.
export type UploadSource = {
  readonly name: string;
  readonly type: string;
  // A fresh stream of the bytes; called again for each retry when
  // replayable is true.
  readonly open: () => ReadableStream<Uint8Array> | AsyncIterable<Uint8Array>;
  readonly replayable: boolean;
};

// A Node Readable (fs.createReadStream) is an AsyncIterable of Buffers.
export type UploadInput =
  | string
  | Blob
  | Uint8Array
  | ArrayBuffer
  | ReadableStream<Uint8Array>
  | AsyncIterable<Uint8Array>
  | UploadSource;

const PDF_TYPE = 'application/pdf';

function isUploadSource(input: object): input is UploadSource {
  return 'open' in input && typeof input.open === 'function' && 'name' in input;
}

// Bytes already in memory are sent as one chunk.
async function* oneChunk(bytes: Uint8Array): AsyncGenerator<Uint8Array> {
  await Promise.resolve();
  yield bytes;
}

// A string is an ID or URL, not an upload; everything else is.
export function toUploadSource(input: Exclude<UploadInput, string>): UploadSource {
  if (input instanceof Blob) {
    const name = input instanceof File ? input.name : 'file.pdf';
    return { name, type: input.type === '' ? PDF_TYPE : input.type, open: () => input.stream(), replayable: true };
  }
  if (input instanceof Uint8Array) return { name: 'file.pdf', type: PDF_TYPE, open: () => oneChunk(input), replayable: true };
  if (input instanceof ArrayBuffer) return { name: 'file.pdf', type: PDF_TYPE, open: () => oneChunk(new Uint8Array(input)), replayable: true };
  if (input instanceof ReadableStream) return { name: 'file.pdf', type: PDF_TYPE, open: () => input, replayable: false };
  if (isUploadSource(input)) return input;
  return { name: 'file.pdf', type: PDF_TYPE, open: () => input, replayable: false };
}
