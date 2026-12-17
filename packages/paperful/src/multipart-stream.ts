// A streaming multipart/form-data body. Text fields come first, then the
// file part, read chunk by chunk as the network takes them (pull-based, so
// a slow server slows the read and memory stays flat). FormData would hold
// the file whole in some runtimes; the API reads parts as they arrive
// (read-upload-stream.ts), so this matches it.
import type { UploadSource } from './upload-input.ts';

const encoder = new TextEncoder();

export type MultipartBody = { readonly stream: ReadableStream<Uint8Array>; readonly contentType: string };

function quote(text: string): string {
  return text.replace(/[\r\n"]/gu, '_');
}

// Names are bracket paths (signer[name], metadata[ref]); arrays are
// indexed (signature_fields[0][page]), which the API turns back into the
// same nested JSON. Booleans and numbers become text; null and undefined
// are left out.
export function flattenFields(value: unknown, prefix: string): [string, string][] {
  if (value === undefined || value === null) return [];
  if (Array.isArray(value)) return value.flatMap((entry: unknown, index) => flattenFields(entry, `${prefix}[${String(index)}]`));
  if (typeof value === 'object') return Object.entries(value).flatMap(([key, entry]) => flattenFields(entry, prefix === '' ? key : `${prefix}[${key}]`));
  if (typeof value === 'string' || typeof value === 'number' || typeof value === 'boolean') return [[prefix, String(value)]];
  return [];
}

async function* readChunks(source: ReadableStream<Uint8Array> | AsyncIterable<Uint8Array>): AsyncGenerator<Uint8Array> {
  if (!(source instanceof ReadableStream)) {
    yield* source;
    return;
  }
  const reader = source.getReader();
  try {
    for (let next = await reader.read(); !next.done; next = await reader.read()) yield next.value;
  } finally {
    reader.releaseLock();
  }
}

async function* readParts(fields: readonly (readonly [string, string])[], file: UploadSource, boundary: string): AsyncGenerator<Uint8Array> {
  for (const [name, text] of fields) {
    yield encoder.encode(`--${boundary}\r\nContent-Disposition: form-data; name="${quote(name)}"\r\n\r\n${text}\r\n`);
  }
  yield encoder.encode(`--${boundary}\r\nContent-Disposition: form-data; name="file"; filename="${quote(file.name)}"\r\nContent-Type: ${file.type}\r\n\r\n`);
  yield* readChunks(file.open());
  yield encoder.encode(`\r\n--${boundary}--\r\n`);
}

export function createMultipartBody(fields: readonly (readonly [string, string])[], file: UploadSource): MultipartBody {
  const boundary = `paperful-${crypto.randomUUID().replaceAll('-', '')}`;
  const parts = readParts(fields, file, boundary);
  const stream = new ReadableStream<Uint8Array>({
    async pull(controller) {
      const next = await parts.next();
      if (next.done) controller.close();
      else controller.enqueue(next.value);
    },
    async cancel() {
      await parts.return(undefined);
    },
  });
  return { stream, contentType: `multipart/form-data; boundary=${boundary}` };
}
