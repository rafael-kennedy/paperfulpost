// The caller's page content as the body of one form XObject, for the
// incremental tail (plan 0002, Revision: streaming upload and incremental
// stamping, Security analysis, item 4). Read from the skeleton, which
// keeps each content stream's bytes as the caller sent them. As in the
// full rewrite (embed-original-page.ts), one content stream is copied
// still encoded, with its /Filter and /DecodeParms; a page split over
// several streams is decoded with the bounded decoder and joined with a
// line feed (a token may not span streams, and viewers end one at a
// stream's end), and the tail compresses the join again. Everything the
// content leaves open (graphics states, a text object, a string, an
// inline image, an array, marked or optional content) ends where the
// form ends, so nothing of it reaches the stamp drawn after the form.
import { PDFArray, PDFBool, PDFDict, PDFHexString, PDFName, PDFNull, PDFNumber, PDFRawStream, PDFRef, PDFString, type PDFContext, type PDFObject, type PDFPage } from 'pdf-lib';
import { decodeStreamBounded } from '@/pdf-worker/decode-stream-bounded';
import { MAX_PAGE_CONTENT_BYTES } from '@/pdf-worker/measure-content-streams';

// filters: the form dict's /Filter and /DecodeParms as PDF text; joined:
// the bytes are a decoded join, still to be compressed.
export type FormContent = { readonly bytes: Uint8Array; readonly filters: string; readonly joined: boolean };

const LINE_FEED = 0x0a;
const MAX_PLAIN_DEPTH = 4;
const FILTER_KEYS = ['Filter', 'DecodeParms'] as const;

function isScalar(value: PDFObject): boolean {
  return value instanceof PDFName || value instanceof PDFNumber || value instanceof PDFBool || value instanceof PDFString || value instanceof PDFHexString || value === PDFNull;
}

// A filter key's value written out directly, references resolved; null
// for anything but plain names, numbers, arrays and dicts.
function formatPlain(context: PDFContext, value: PDFObject, depth: number): string | null {
  const resolved = value instanceof PDFRef ? context.lookup(value) : value;
  if (resolved === undefined || depth > MAX_PLAIN_DEPTH) return null;
  if (isScalar(resolved)) return resolved.toString();
  if (resolved instanceof PDFArray) {
    const parts = resolved.asArray().map((entry) => formatPlain(context, entry, depth + 1));
    return parts.every((part) => part !== null) ? `[${parts.join(' ')}]` : null;
  }
  if (!(resolved instanceof PDFDict)) return null;
  const parts = resolved.entries().map(([key, entry]) => {
    const formatted = formatPlain(context, entry, depth + 1);
    return formatted === null ? null : `${key.toString()} ${formatted}`;
  });
  return parts.every((part) => part !== null) ? `<<${parts.join(' ')}>>` : null;
}

function formatFilters(context: PDFContext, stream: PDFRawStream): string | null {
  const parts: string[] = [];
  for (const key of FILTER_KEYS) {
    const value = stream.dict.get(PDFName.of(key));
    if (value === undefined) continue;
    const formatted = formatPlain(context, value, 0);
    if (formatted === null) return null;
    parts.push(` /${key} ${formatted}`);
  }
  return parts.join('');
}

function listContentStreams(context: PDFContext, page: PDFPage): PDFRawStream[] {
  const contents = page.node.get(PDFName.of('Contents'));
  if (contents === undefined) return [];
  const resolved = context.lookup(contents);
  const references = resolved instanceof PDFArray ? resolved.asArray() : [contents];
  return references.flatMap((reference) => {
    const stream = context.lookup(reference);
    return stream instanceof PDFRawStream ? [stream] : [];
  });
}

function joinDecoded(streams: readonly PDFRawStream[]): Uint8Array {
  const parts = streams.map((stream) => decodeStreamBounded(stream, MAX_PAGE_CONTENT_BYTES));
  const joined = new Uint8Array(parts.reduce((sum, part) => sum + part.length + 1, 0));
  let at = 0;
  for (const part of parts) {
    joined.set(part, at);
    joined[at + part.length] = LINE_FEED;
    at += part.length + 1;
  }
  return joined;
}

// The page's content as viewers read it: every stream decoded, joined
// with a line feed. The stamp probe (build-stamp-probe.ts) reads this.
export function readDecodedContent(context: PDFContext, page: PDFPage): Uint8Array {
  return joinDecoded(listContentStreams(context, page));
}

// page: a page of the skeleton, read through context (the skeleton's).
export function readFormContent(context: PDFContext, page: PDFPage): FormContent {
  const streams = listContentStreams(context, page);
  const [only] = streams;
  if (only !== undefined && streams.length === 1) {
    const filters = formatFilters(context, only);
    if (filters !== null) return { bytes: only.getContents(), filters, joined: false };
  }
  return { bytes: joinDecoded(streams), filters: '', joined: true };
}
