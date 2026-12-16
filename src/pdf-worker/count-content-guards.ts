// What the incremental stamp's guard must undo on each page (plan 0002,
// Revision: streaming upload and incremental stamping). The caller's
// content is drawn on the page itself, not inside a form, so its
// graphics state reaches whatever follows it. The tail wraps it in
// "q" S + 1 times and "Q" O + 1 times, where S (surplus) is the most
// states the content pops beyond its own pushes at any point and O (open)
// the depth it ends at above that lowest point; content that leaves a
// text object open cannot be wrapped.
// Counted on the skeleton's decoded content with the analysis copy's
// tokenizer; inline image data is skipped as canonicalize-content.ts does.
import { PDFArray, PDFName, PDFRawStream, type PDFDocument, type PDFObject } from 'pdf-lib';
import { decodeStreamBounded } from '@/pdf-worker/decode-stream-bounded';
import { readContentToken, skipWhitespace } from '@/pdf-worker/read-content-token';

export type ContentGuards = { readonly surplus: number; readonly open: number; readonly textOpen: boolean };

const MAX_PAGE_CONTENT_BYTES = 4 * 1024 * 1024;

function listStreams(document: PDFDocument, contents: PDFObject | undefined): PDFRawStream[] {
  const resolved = contents === undefined ? undefined : document.context.lookup(contents);
  const entries = resolved instanceof PDFArray ? resolved.asArray().map((entry) => document.context.lookup(entry)) : [resolved];
  return entries.filter((entry) => entry instanceof PDFRawStream);
}

function readPageContent(document: PDFDocument, contents: PDFObject | undefined): Uint8Array {
  const parts = listStreams(document, contents).map((stream) => decodeStreamBounded(stream, MAX_PAGE_CONTENT_BYTES));
  const joined = new Uint8Array(parts.reduce((sum, part) => sum + part.length + 1, 0));
  let at = 0;
  for (const part of parts) {
    joined.set(part, at);
    joined[at + part.length] = 0x0a;
    at += part.length + 1;
  }
  return joined;
}

function isWord(content: Uint8Array, token: { readonly start: number; readonly end: number }, word: string): boolean {
  if (token.end - token.start !== word.length) return false;
  for (let index = 0; index < word.length; index += 1) if (content[token.start + index] !== word.charCodeAt(index)) return false;
  return true;
}

function isSeparator(byte: number | undefined): boolean {
  return byte === undefined || byte === 0x20 || byte === 0x0a || byte === 0x0d || byte === 0x09 || byte === 0x0c || byte === 0x00;
}

// The index after an inline image's EI, from its ID.
function skipInlineImage(content: Uint8Array, start: number): number {
  for (let at = content.indexOf(0x45, start); at !== -1; at = content.indexOf(0x45, at + 1)) {
    if (content[at + 1] === 0x49 && isSeparator(content[at - 1]) && isSeparator(content[at + 2])) return at + 2;
  }
  return content.length;
}

type Count = { depth: number; lowest: number; textDepth: number };

function countToken(count: Count, content: Uint8Array, token: { readonly start: number; readonly end: number }): void {
  if (isWord(content, token, 'q')) count.depth += 1;
  else if (isWord(content, token, 'Q')) count.depth -= 1;
  else if (isWord(content, token, 'BT')) count.textDepth += 1;
  else if (isWord(content, token, 'ET')) count.textDepth -= 1;
  count.lowest = Math.min(count.lowest, count.depth);
}

export function countContentGuards(content: Uint8Array): ContentGuards {
  const count: Count = { depth: 0, lowest: 0, textDepth: 0 };
  for (let index = skipWhitespace(content, 0); index < content.length; index = skipWhitespace(content, index)) {
    const token = readContentToken(content, index);
    index = Math.max(token.end, index + 1);
    if (token.kind !== 'regular') continue;
    if (isWord(content, token, 'ID')) {
      index = skipInlineImage(content, index);
      continue;
    }
    countToken(count, content, token);
  }
  const surplus = -count.lowest;
  return { surplus, open: count.depth + surplus, textOpen: count.textDepth !== 0 };
}

export function countPageGuards(document: PDFDocument): ContentGuards[] {
  return document.getPages().map((page) => countContentGuards(readPageContent(document, page.node.get(PDFName.of('Contents')))));
}
