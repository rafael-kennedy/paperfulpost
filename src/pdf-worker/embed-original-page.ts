// An original page as a form XObject in the stamped document (plan 0001,
// The stamped document, Sanitizing). pdf-lib's own embedPage would do,
// but it decodes the page's content with pdf-lib's inflater, which the
// inflate guard cannot bound behind a second filter (Deviations, strict
// Flate), and its object copier carries every object the page reaches,
// annotations and actions included, into the output. So the form is built
// here: its content is the page's one content stream exactly as sent,
// filters and all, so an unbranded page prints byte for byte as the caller
// made it; a page split over several streams is decoded with the bounded
// decoder and joined. Its resources are copied through an allowlist
// (page-resource-allowlist.ts): per kind of object only the keys drawing
// reads, so no action, file specification, external reference or anything
// else reaches the signer (verify-13, V13-1).
import {
  PDFArray, PDFBool, PDFDict, PDFHexString, PDFName, PDFNull, PDFNumber, PDFRawStream, PDFRef, PDFString, type PDFContext, type PDFDocument, type PDFObject, type PDFPage,
} from 'pdf-lib';
import { decodeStreamBounded } from '@/pdf-worker/decode-stream-bounded';
import { MAX_PAGE_CONTENT_BYTES } from '@/pdf-worker/measure-content-streams';
import type { PageFrame } from '@/pdf-worker/page-frame';
import { CONTENT_FILTER_SCHEMA, isHostileObject, PAGE_RESOURCES, PLAIN_VALUE, type ResourceSchema } from '@/pdf-worker/page-resource-allowlist';

const LINE_FEED = new Uint8Array([0x0a]);
const LENGTH = PDFName.of('Length');

// refs: each source object already copied, by the schema it was copied
// with, since one object may be reached as two kinds.
export type PageCopier = { readonly source: PDFContext; readonly target: PDFContext; readonly refs: Map<PDFRef, Map<ResourceSchema, PDFRef>> };

export function createPageCopier(source: PDFDocument, target: PDFDocument): PageCopier {
  return { source: source.context, target: target.context, refs: new Map() };
}

// The dict's allowed keys, or a name map's allowed entries. null drops
// the dict: plain values allow none, and a hostile or unaccepted one goes
// whole.
function copyDict(copier: PageCopier, dict: PDFDict, schema: ResourceSchema): PDFDict | null {
  if (schema === PLAIN_VALUE) return null;
  if (schema.entries !== null) return copyNameMap(copier, dict, schema);
  if (isHostileObject(dict) || (schema.accept !== null && !schema.accept(dict))) return null;
  const copied = copier.target.obj({});
  for (const [key, value] of dict.entries()) {
    const child = schema.keys.get(key);
    if (child !== undefined) copied.set(key, copyObject(copier, value, child));
  }
  return copied;
}

// A name map's keys are resource or glyph names (a font named /F, a Type 3
// glyph named /S), not dict keys, so the map itself is never judged
// (verify-14, V14-1). Its values are: each must be a dict or a stream,
// copied and judged through the entries schema, or, for a color space, an
// array or one of the map's allowed names. Any other value, and any value
// the entries schema drops, leaves no entry, so an action or a file spec
// given as the map itself keeps none of its keys (verify-15, V15-1).
function isNameMapValue(schema: ResourceSchema, resolved: PDFObject | undefined): boolean {
  if (resolved instanceof PDFDict || resolved instanceof PDFRawStream) return true;
  if (resolved instanceof PDFArray) return schema.entryArrays;
  return resolved instanceof PDFName && schema.entryNames.has(resolved);
}

function copyNameMap(copier: PageCopier, dict: PDFDict, schema: ResourceSchema): PDFDict {
  const entries = schema.entries ?? PLAIN_VALUE;
  const copied = copier.target.obj({});
  for (const [key, value] of dict.entries()) {
    if (!isNameMapValue(schema, copier.source.lookup(value))) continue;
    const child = copyObject(copier, value, entries);
    // A reference still being copied (a cycle) has no value yet and stays.
    if ((child instanceof PDFRef ? copier.target.lookup(child) : child) !== PDFNull) copied.set(key, child);
  }
  return copied;
}

function isPlainValue(value: PDFObject | undefined): boolean {
  return value instanceof PDFName || value instanceof PDFNumber || value instanceof PDFBool || value instanceof PDFString || value instanceof PDFHexString;
}

// Under a name map's schema only a dict is copied; a stream only under a
// schema that reads stream bytes, so a script's text cannot ride as a
// font or a graphics state.
function copyDirect(copier: PageCopier, value: PDFObject | undefined, schema: ResourceSchema): PDFObject {
  if (value instanceof PDFRawStream) {
    const dict = schema.keys.has(LENGTH) ? copyDict(copier, value.dict, schema) : null;
    return dict === null ? PDFNull : PDFRawStream.of(dict, value.getContents());
  }
  if (value instanceof PDFDict) return copyDict(copier, value, schema) ?? PDFNull;
  if (schema.entries !== null) return PDFNull;
  if (value instanceof PDFArray) return copier.target.obj(value.asArray().map((element) => copyObject(copier, element, schema)));
  return value !== undefined && isPlainValue(value) ? value : PDFNull;
}

function copyObject(copier: PageCopier, value: PDFObject, schema: ResourceSchema): PDFObject {
  if (!(value instanceof PDFRef)) return copyDirect(copier, value, schema);
  const copies = copier.refs.get(value) ?? new Map<ResourceSchema, PDFRef>();
  copier.refs.set(value, copies);
  const known = copies.get(schema);
  if (known !== undefined) return known;
  const ref = copier.target.nextRef();
  copies.set(schema, ref);
  copier.target.assign(ref, copyDirect(copier, copier.source.lookup(value), schema));
  return ref;
}

function copyResources(copier: PageCopier, page: PDFPage): PDFDict {
  const resources = copier.source.lookup(page.node.getInheritableAttribute(PDFName.of('Resources')));
  return (resources instanceof PDFDict ? copyDict(copier, resources, PAGE_RESOURCES) : null) ?? copier.target.obj({});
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

// The form's content and the filter keys that read it.
function buildFormContent(copier: PageCopier, page: PDFPage): { readonly bytes: Uint8Array; readonly filters: readonly (readonly [PDFName, PDFObject])[] } {
  const streams = listContentStreams(copier.source, page);
  const [only] = streams;
  if (only !== undefined && streams.length === 1) {
    const filters = Object.entries(CONTENT_FILTER_SCHEMA).flatMap(([name, schema]) => {
      const key = PDFName.of(name);
      const value = only.dict.get(key);
      return value === undefined ? [] : [[key, copyObject(copier, value, schema)] as const];
    });
    return { bytes: only.getContents(), filters };
  }
  const parts = streams.flatMap((stream) => [decodeStreamBounded(stream, MAX_PAGE_CONTENT_BYTES), LINE_FEED]);
  const joined = new Uint8Array(parts.reduce((sum, part) => sum + part.length, 0));
  let offset = 0;
  for (const part of parts) {
    joined.set(part, offset);
    offset += part.length;
  }
  return { bytes: joined, filters: [] };
}

// The form, drawn by the caller in user space: its BBox is the visible
// area, which clips it as a viewer clips the page.
export function embedOriginalPage(copier: PageCopier, page: PDFPage, frame: PageFrame): PDFRef {
  const content = buildFormContent(copier, page);
  const { x, y, width, height } = frame.view;
  const dict = copier.target.obj({ Type: 'XObject', Subtype: 'Form', BBox: [x, y, x + width, y + height], Matrix: [1, 0, 0, 1, 0, 0] });
  dict.set(PDFName.of('Resources'), copyResources(copier, page));
  for (const [key, value] of content.filters) dict.set(key, value);
  return copier.target.register(PDFRawStream.of(dict, content.bytes));
}
