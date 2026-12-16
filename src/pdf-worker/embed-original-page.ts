// An original page as a form XObject in the stamped document (plan 0001,
// The stamped document, Sanitizing). pdf-lib's own embedPage would do,
// but it decodes the page's content with pdf-lib's inflater, which the
// inflate guard cannot bound behind a second filter (Deviations, strict
// Flate), and its object copier carries every object the page reaches,
// annotations and actions included, into the output. So the form is built
// here: its content is the page's one content stream exactly as sent,
// filters and all, so an unbranded page prints byte for byte as the caller
// made it; a page split over several streams is decoded with the bounded
// decoder and joined. Its resources are copied with only the resource
// categories, and the copy drops every key that names an action, a
// script, an annotation, a parent or an attachment, so nothing but
// drawing reaches the signer.
import {
  PDFArray, PDFBool, PDFDict, PDFHexString, PDFName, PDFNull, PDFNumber, PDFRawStream, PDFRef, PDFString, type PDFContext, type PDFDocument, type PDFObject, type PDFPage,
} from 'pdf-lib';
import { decodeStreamBounded } from '@/pdf-worker/decode-stream-bounded';
import { MAX_PAGE_CONTENT_BYTES } from '@/pdf-worker/measure-content-streams';
import type { PageFrame } from '@/pdf-worker/page-frame';

const RESOURCE_KEYS = ['Font', 'XObject', 'ExtGState', 'ColorSpace', 'Pattern', 'Shading', 'Properties', 'ProcSet'].map((key) => PDFName.of(key));
const DROPPED_KEYS: ReadonlySet<PDFName> = new Set([
  'Parent', 'P', 'AA', 'A', 'OpenAction', 'JS', 'JavaScript', 'Annots', 'EmbeddedFiles', 'EF', 'FileAttachment', 'Names', 'AcroForm', 'URI', 'Launch',
  'SubmitForm', 'Next', 'Dest', 'Metadata', 'PieceInfo', 'StructParent', 'StructParents',
].map((key) => PDFName.of(key)));
const CONTENT_FILTER_KEYS = ['Filter', 'DecodeParms'].map((key) => PDFName.of(key));
const LINE_FEED = new Uint8Array([0x0a]);

export type PageCopier = { readonly source: PDFContext; readonly target: PDFContext; readonly refs: Map<PDFRef, PDFRef> };

export function createPageCopier(source: PDFDocument, target: PDFDocument): PageCopier {
  return { source: source.context, target: target.context, refs: new Map() };
}

function copyDict(copier: PageCopier, dict: PDFDict): PDFDict {
  const copied = copier.target.obj({});
  for (const [key, value] of dict.entries()) if (!DROPPED_KEYS.has(key)) copied.set(key, copyObject(copier, value));
  return copied;
}

function copyDirect(copier: PageCopier, value: PDFObject | undefined): PDFObject {
  if (value instanceof PDFRawStream) return PDFRawStream.of(copyDict(copier, value.dict), value.getContents());
  if (value instanceof PDFDict) return copyDict(copier, value);
  if (value instanceof PDFArray) return copier.target.obj(value.asArray().map((element) => copyObject(copier, element)));
  if (value instanceof PDFName || value instanceof PDFNumber || value instanceof PDFBool || value instanceof PDFString || value instanceof PDFHexString) return value;
  return PDFNull;
}

function copyObject(copier: PageCopier, value: PDFObject): PDFObject {
  if (!(value instanceof PDFRef)) return copyDirect(copier, value);
  const known = copier.refs.get(value);
  if (known !== undefined) return known;
  const ref = copier.target.nextRef();
  copier.refs.set(value, ref);
  copier.target.assign(ref, copyDirect(copier, copier.source.lookup(value)));
  return ref;
}

function copyResources(copier: PageCopier, page: PDFPage): PDFDict {
  const resources = copier.source.lookup(page.node.getInheritableAttribute(PDFName.of('Resources')));
  const copied = copier.target.obj({});
  if (!(resources instanceof PDFDict)) return copied;
  for (const key of RESOURCE_KEYS) {
    const value = resources.get(key);
    if (value !== undefined) copied.set(key, copyObject(copier, value));
  }
  return copied;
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
    const filters = CONTENT_FILTER_KEYS.flatMap((key) => {
      const value = only.dict.get(key);
      return value === undefined ? [] : [[key, copyObject(copier, value)] as const];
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
