// The incremental stamp (plan 0002, Revision: streaming upload and
// incremental stamping): the tail appended to the caller's original. New
// objects are drawn with pdf-lib, by the same code as the full rewrite,
// in a scratch document whose object numbers start at the original's next
// free number; each caller page is overridden under its own number, its
// content wrapped in one form XObject with the page's own resources
// (read-form-content.ts), so every state the content leaves open ends at
// the form's end, and the stamp drawn after it as a second form XObject.
// The page's own content is ours alone. The catalog holds only the
// page tree and is written under every root number the original's
// trailers name. Nothing of the original is read here but its skeleton
// (whose content streams are the caller's bytes) and page map: the
// caller's 100 MB never reach this code.
import { PDFArray, PDFDict, PDFName, PDFRawStream, PDFContentStream, PDFRef, PDFStream, decodePDFRawStream, type PDFContext, type PDFImage, type PDFObject, type PDFPage } from 'pdf-lib';
import { createAppError, createParamError } from '@/errors/app-error';
import { PDF_PARAM, type SkeletonPage, type SkeletonPageMap } from '@/pdf-worker/pdf-worker-contract';
import { IDENTITY, multiplyMatrices, type Matrix, type PageFrame } from '@/pdf-worker/page-frame';
import { createCompleteCursor, PDF_MALFORMED, readPDFValue } from '@/pdf-worker/read-pdf-object';
import { formatNumber, SHRINK_SCALE, type StampCorner } from '@/pdf-worker/stamp-corner';
import {
  addRawContent, checkInstructions, chooseCorners, decodeBase64, finishPage, formatMatrix, readTagBoxes, startStamping, TAG_PAD, type StampSource, type Stamping,
} from '@/pdf-worker/stamp-pdf';
import { addAppendedSignaturePage, addCoverSheet, addReturnSheet, readFirstWords } from '@/pdf-worker/stamp-sheets';
import { LOGO_BLACK_PNG_BASE64 } from '@/pdf-worker/stamp-logos';
import { readFormContent } from '@/pdf-worker/read-form-content';
import { deflate } from 'pako';

export type IncrementalSource = StampSource & { readonly pageMap: SkeletonPageMap };

function invertMatrix([a, b, c, d, e, f]: Matrix): Matrix {
  const determinant = a * d - b * c;
  if (determinant === 0) throw createParamError('ERR_PDF_UNPROCESSABLE', PDF_PARAM);
  return [d / determinant, -b / determinant, -c / determinant, a / determinant, (c * f - d * e) / determinant, (b * e - a * f) / determinant];
}

function shrinkFor(frame: PageFrame, shrunk: boolean): Matrix {
  return shrunk ? [SHRINK_SCALE, 0, 0, SHRINK_SCALE, 0, (1 - SHRINK_SCALE) * frame.height] : IDENTITY;
}

function readStreamText(context: PDFContext, ref: PDFObject): Uint8Array {
  const stream = context.lookup(ref);
  if (stream instanceof PDFContentStream) return stream.getUnencodedContents();
  if (stream instanceof PDFRawStream) return decodePDFRawStream(stream).decode();
  return new Uint8Array(0);
}

// A scratch page, drawn in displayed space, as one form XObject.
function toForm(context: PDFContext, page: PDFPage, frame: PageFrame): PDFRef {
  const contents = context.lookup(page.node.get(PDFName.of('Contents')));
  const refs = contents instanceof PDFArray ? contents.asArray() : [page.node.get(PDFName.of('Contents')) ?? PDFName.of('Null')];
  const parts = refs.map((ref) => new TextDecoder('latin1').decode(readStreamText(context, ref)));
  const form = context.flateStream(parts.join('\n'), {
    Type: 'XObject', Subtype: 'Form', BBox: [0, 0, frame.width, frame.height], Resources: page.node.get(PDFName.of('Resources')) ?? context.obj({}),
  });
  return context.register(form);
}

type Override = { readonly page: SkeletonPage; readonly text: string };

// The wrapper form around the caller's content: its dict as PDF text, with
// the caller's own resources by reference, and its stream bytes.
type Wrapper = { readonly num: number; readonly head: string; readonly body: Uint8Array };

type CallerPage = { readonly index: number; readonly frame: PageFrame; readonly corner: StampCorner | null; readonly source: IncrementalSource };

// The name our page content draws the caller's page by. The page's own
// resources hold only it and the stamp, so no caller name can collide.
const WRAPPER_NAME = 'PfpPage';

function formatBox(box: readonly number[]): string {
  return `[${box.map(formatNumber).join(' ')}]`;
}

// The caller's page as one form XObject: the visible area as /BBox, which
// clips it as a viewer clips the page, the identity /Matrix, and the
// page's effective (inherited) resources, as the full rewrite builds it.
function wrapCallerContent(context: PDFContext, at: CallerPage & { readonly page: SkeletonPage }): Wrapper {
  const skeletonPage = at.source.checked.document.getPages()[at.index];
  if (skeletonPage === undefined) throw createAppError('ERR_INTERNAL');
  const content = readFormContent(at.source.checked.document.context, skeletonPage);
  // Level 1: the join is up to 12 MiB, and the default level took create
  // to 3.3 to 3.9 s of CPU on it (verify-25, V25-6); at level 1 it is 2.3
  // to 2.6 s, no more than storing the join uncompressed.
  const body = content.joined ? deflate(content.bytes, { level: 1 }) : content.bytes;
  const filters = content.joined ? ' /Filter /FlateDecode' : content.filters;
  const { x, y, width, height } = at.frame.view;
  const resources = `<<${at.page.resources} /XObject <<${at.page.xobjects}>>>>`;
  const head = `<</Type /XObject /Subtype /Form /BBox ${formatBox([x, y, x + width, y + height])} /Matrix [1 0 0 1 0 0] /Resources ${resources}${filters} /Length ${String(body.length)}>>`;
  return { num: context.nextRef().objectNumber, head, body };
}

function drawCallerPage(stamping: Stamping, at: CallerPage): { readonly override: Override; readonly wrapper: Wrapper; readonly refs: PDFRef[] } {
  const { document } = stamping;
  const { context } = document;
  const { frame, index } = at;
  const page = at.source.pageMap.pages[index];
  if (page === undefined) throw createAppError('ERR_INTERNAL');
  const shrunk = stamping.instructions.branding === 'standard' && at.corner === null;
  const shrink = shrinkFor(frame, shrunk);
  const canvas = document.addPage([frame.width, frame.height]);
  const whiteOut = readTagBoxes(at.source.fields, index + 1)
    .map((box) => `${formatNumber(box.x - TAG_PAD)} ${formatNumber(box.y - TAG_PAD)} ${formatNumber(box.width + 2 * TAG_PAD)} ${formatNumber(box.height + 2 * TAG_PAD)} re`);
  if (whiteOut.length > 0) addRawContent(document, canvas, `q ${formatMatrix(shrink)} cm 1 g\n${whiteOut.join('\n')}\nf\nQ\n`);
  finishPage(stamping, canvas, { corner: at.corner ?? 'bottom_right', number: index + 1 });
  const form = toForm(context, canvas, frame);
  const wrapper = wrapCallerContent(context, { ...at, page });
  const toUser = invertMatrix(frame.matrix);
  const userShrink = multiplyMatrices(multiplyMatrices(frame.matrix, shrink), toUser);
  // The caller's content runs inside its form, so whatever state it leaves
  // open ends there; the stamp is drawn after it, in the page's own state.
  // pdf.js alone lets a surplus Q pop states saved outside the form; the
  // survey counted how many from pdf.js's own operator list
  // (check-stamp-order.ts). The shrink is set before the surplus q, so
  // such a Q restores a state that still holds it, and the restores after
  // the form that find no state left are ignored.
  const surplus = 'q '.repeat(page.surplus);
  const restores = 'Q '.repeat(page.surplus + 1);
  const draw = context.register(context.stream(
    `q ${shrunk ? `${formatMatrix(userShrink)} cm ` : ''}${surplus}/${WRAPPER_NAME} Do ${restores}\nq ${formatMatrix(toUser)} cm /${page.stampName} Do Q\n`, {},
  ));
  const text = `/Resources <</XObject <</${WRAPPER_NAME} ${String(wrapper.num)} 0 R /${page.stampName} ${form.toString()}>>>> /Contents ${draw.toString()}`;
  return { override: { page, text }, wrapper, refs: [form, draw] };
}

function writeOverride(override: Override, pagesRef: PDFRef): string {
  const { page } = override;
  const boxes = `/MediaBox ${formatBox(page.mediaBox)}${page.cropBox === null ? '' : ` /CropBox ${formatBox(page.cropBox)}`}`;
  const extra = `${page.rotate === 0 ? '' : ` /Rotate ${formatNumber(page.rotate)}`}${page.group === null ? '' : ` /Group ${page.group}`}`;
  return `<</Type /Page /Parent ${pagesRef.toString()} ${boxes}${extra} ${override.text}>>`;
}

// The page map's PDF text is checked to read back as PDF values before it
// is written, so a damaged bundle cannot inject syntax into the tail.
function checkPDFText(text: string, wrap: (inner: string) => string): void {
  const cursor = createCompleteCursor(Uint8Array.from(wrap(text), (character) => character.charCodeAt(0) & 0xff));
  try {
    readPDFValue(cursor);
  } catch (error) {
    if (error === PDF_MALFORMED || typeof error === 'symbol') throw createAppError('ERR_INVALID_REQUEST');
    throw error;
  }
  if (cursor.position !== cursor.bytes.length) throw createAppError('ERR_INVALID_REQUEST');
}

function checkPageMap(pageMap: SkeletonPageMap): void {
  for (const page of pageMap.pages) {
    checkPDFText(page.resources, (inner) => `<<${inner}>>`);
    checkPDFText(page.xobjects, (inner) => `<<${inner}>>`);
    if (page.group !== null) checkPDFText(page.group, (inner) => inner);
  }
  if (pageMap.id !== null) checkPDFText(pageMap.id, (inner) => inner);
}

// Every new object the tail needs: reachable from its roots, numbered at
// or above the first free number. Lower numbers are the original's.
function collectObjects(context: PDFContext, roots: readonly PDFRef[], firstObject: number): Map<number, PDFObject> {
  const found = new Map<number, PDFObject>();
  const pending: PDFObject[] = [...roots];
  for (let next = pending.pop(); next !== undefined; next = pending.pop()) {
    if (next instanceof PDFRef) {
      if (next.objectNumber < firstObject || found.has(next.objectNumber)) continue;
      const object = context.lookup(next);
      if (object === undefined) throw createAppError('ERR_INTERNAL');
      found.set(next.objectNumber, object);
      pending.push(object);
    } else if (next instanceof PDFDict) {
      pending.push(...next.values());
    } else if (next instanceof PDFArray) {
      pending.push(...next.asArray());
    } else if (next instanceof PDFStream) {
      pending.push(next.dict);
    }
  }
  return found;
}

type TailWriter = { readonly base: number; readonly parts: Uint8Array[]; size: number; readonly rows: Map<number, { readonly offset: number; readonly gen: number }> };

function writeBytes(writer: TailWriter, part: string | Uint8Array): void {
  const bytes = typeof part === 'string' ? Uint8Array.from(part, (character) => character.charCodeAt(0) & 0xff) : part;
  writer.parts.push(bytes);
  writer.size += bytes.length;
}

function writeObject(writer: TailWriter, ref: { readonly num: number; readonly gen: number }, body: string | PDFObject): void {
  writer.rows.set(ref.num, { offset: writer.base + writer.size, gen: ref.gen });
  writeBytes(writer, `${ref.num} ${ref.gen} obj\n`);
  if (typeof body === 'string') {
    writeBytes(writer, body);
  } else {
    const bytes = new Uint8Array(body.sizeInBytes());
    body.copyBytesInto(bytes, 0);
    writeBytes(writer, bytes);
  }
  writeBytes(writer, '\nendobj\n');
}

function writeStreamObject(writer: TailWriter, wrapper: Wrapper): void {
  writer.rows.set(wrapper.num, { offset: writer.base + writer.size, gen: 0 });
  writeBytes(writer, `${String(wrapper.num)} 0 obj\n${wrapper.head}\nstream\n`);
  writeBytes(writer, wrapper.body);
  writeBytes(writer, '\nendstream\nendobj\n');
}

function groupRows(rows: ReadonlyMap<number, { readonly offset: number; readonly gen: number }>): (readonly [number, number])[] {
  const numbers = [...rows.keys()].sort((left, right) => left - right);
  const runs: [number, number][] = [];
  for (const num of numbers) {
    const last = runs.at(-1);
    if (last !== undefined && last[0] + last[1] === num) last[1] += 1;
    else runs.push([num, 1]);
  }
  return runs;
}

function writeXrefTable(writer: TailWriter, trailer: string): void {
  const at = writer.base + writer.size;
  const lines = ['xref'];
  for (const [first, count] of groupRows(writer.rows)) {
    lines.push(`${first} ${count}`);
    for (let num = first; num < first + count; num += 1) {
      const row = writer.rows.get(num);
      lines.push(`${String(row?.offset ?? 0).padStart(10, '0')} ${String(row?.gen ?? 0).padStart(5, '0')} n `);
    }
  }
  writeBytes(writer, `${lines.join('\n')}\ntrailer\n<<${trailer}>>\nstartxref\n${at}\n%%EOF\n`);
}

function writeXrefStream(writer: TailWriter, at: { readonly context: PDFContext; readonly trailer: string; readonly num: number }): void {
  const offset = writer.base + writer.size;
  writer.rows.set(at.num, { offset, gen: 0 });
  const runs = groupRows(writer.rows);
  const rowBytes = runs.flatMap(([first, count]) => Array.from({ length: count }, (_, step) => {
    const row = writer.rows.get(first + step) ?? { offset: 0, gen: 0 };
    return [1, (row.offset >>> 24) & 255, (row.offset >>> 16) & 255, (row.offset >>> 8) & 255, row.offset & 255, (row.gen >>> 8) & 255, row.gen & 255];
  }).flat());
  const index = runs.flatMap(([first, count]) => [first, count]).join(' ');
  writeBytes(writer, `${at.num} 0 obj\n<</Type /XRef /W [1 4 2] /Index [${index}] ${at.trailer} /Length ${rowBytes.length}>>\nstream\n`);
  writeBytes(writer, Uint8Array.from(rowBytes));
  writeBytes(writer, `\nendstream\nendobj\nstartxref\n${offset}\n%%EOF\n`);
}

type Sheets = { readonly source: IncrementalSource; readonly total: number; readonly blackLogo: PDFImage | null };

function addSheets(stamping: Stamping, { source, total, blackLogo }: Sheets): { readonly first: PDFPage[]; readonly last: PDFPage[] } {
  const { document } = stamping;
  const cover = addCoverSheet(document, { fonts: stamping.fonts, logo: blackLogo });
  finishPage(stamping, cover, null);
  const first = [cover];
  const last: PDFPage[] = [];
  if (source.fields[0]?.source === 'appended') {
    const appended = addAppendedSignaturePage(document, stamping.fonts);
    finishPage(stamping, appended, { corner: 'bottom_right', number: total });
    last.push(appended);
  }
  if (source.instructions.branding === 'unbranded' && source.instructions.reference !== null) {
    const firstWords = source.layout.pages.map((page) => readFirstWords(page.text));
    const sheet = addReturnSheet(document, { fonts: stamping.fonts, reference: source.instructions.reference, firstWords });
    finishPage(stamping, sheet, null);
    last.push(sheet);
  }
  return { first, last };
}

type Drawn = {
  readonly context: PDFContext; readonly pagesRef: PDFRef; readonly objects: Map<number, PDFObject>; readonly overrides: readonly Override[]; readonly wrappers: readonly Wrapper[];
};

// Draws every new object in the scratch document and links our page tree:
// cover sheet, the caller's pages under their own numbers, then any
// appended signature page and return sheet.
async function drawTail(source: IncrementalSource): Promise<Drawn> {
  const { pageMap } = source;
  const total = pageMap.pages.length + (source.fields[0]?.source === 'appended' ? 1 : 0);
  checkInstructions(source.instructions, total);
  const corners = await chooseCorners(source);
  const stamping = await startStamping(source, { total, firstObject: pageMap.nextObject });
  const blackLogo = source.instructions.branding === 'standard' ? await stamping.document.embedPng(decodeBase64(LOGO_BLACK_PNG_BASE64)) : null;
  const sheets = addSheets(stamping, { source, total, blackLogo });
  const drawn = corners.map(({ frame, corner }, index) => drawCallerPage(stamping, { index, frame, corner, source }));
  await stamping.document.flush();
  const { context } = stamping.document;
  const pagesRef = context.nextRef();
  for (const page of [...sheets.first, ...sheets.last]) page.node.set(PDFName.of('Parent'), pagesRef);
  const kids = [...sheets.first.map((page) => page.ref), ...pageMap.pages.map((page) => PDFRef.of(page.ref[0], page.ref[1])), ...sheets.last.map((page) => page.ref)];
  context.assign(pagesRef, context.obj({ Type: 'Pages', Kids: kids, Count: kids.length }));
  const objects = collectObjects(context, [pagesRef, ...drawn.flatMap((page) => page.refs)], pageMap.nextObject);
  return { context, pagesRef, objects, overrides: drawn.map((page) => page.override), wrappers: drawn.map((page) => page.wrapper) };
}

function joinTail(writer: TailWriter): Uint8Array {
  const tail = new Uint8Array(writer.size);
  let at = 0;
  for (const part of writer.parts) {
    tail.set(part, at);
    at += part.length;
  }
  return tail;
}

export async function stampIncremental(source: IncrementalSource): Promise<Uint8Array> {
  const { pageMap } = source;
  checkPageMap(pageMap);
  if (source.checked.inspected.pageCount !== pageMap.pages.length) throw createParamError('ERR_PDF_UNPROCESSABLE', PDF_PARAM);
  const [root] = pageMap.roots;
  if (root === undefined) throw createAppError('ERR_INTERNAL');
  const { context, pagesRef, objects, overrides, wrappers } = await drawTail(source);
  const writer: TailWriter = { base: pageMap.size, parts: [], size: 0, rows: new Map() };
  writeBytes(writer, '\n');
  for (const [num, object] of [...objects].sort(([left], [right]) => left - right)) writeObject(writer, { num, gen: 0 }, object);
  for (const wrapper of wrappers) writeStreamObject(writer, wrapper);
  for (const override of overrides) writeObject(writer, { num: override.page.ref[0], gen: override.page.ref[1] }, writeOverride(override, pagesRef));
  for (const [num, gen] of pageMap.roots) if (!writer.rows.has(num)) writeObject(writer, { num, gen }, `<</Type /Catalog /Pages ${pagesRef.toString()}>>`);
  const xrefNum = context.nextRef().objectNumber;
  const size = Math.max(xrefNum + 1, pageMap.nextObject);
  const trailer = `/Size ${size} /Root ${root[0]} ${root[1]} R /Prev ${pageMap.startxref}${pageMap.id === null ? '' : ` /ID ${pageMap.id}`}`;
  if (pageMap.lastKind === 'stream') writeXrefStream(writer, { context, trailer, num: xrefNum });
  else writeXrefTable(writer, trailer);
  return joinTail(writer);
}
