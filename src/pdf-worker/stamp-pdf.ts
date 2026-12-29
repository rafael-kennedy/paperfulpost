// The stamped document: a new
// PDF in which each of the caller's pages is drawn whole as a form XObject
// (embed-original-page.ts) on a page of its displayed size, the tag text
// whited out on top of it, and, unless unbranded, the stamp in the first
// free corner (stamp-corner.ts) or, with none free, on the page shrunk to
// 96%. A cover sheet comes first; the appended signature page, when no
// field was placed, and the unbranded return sheet come last. In test
// mode every page carries the watermark. Content bounds come from the
// analysis copy (find-drawn-corners.ts) and pdfjs's text runs, never from
// the caller's bytes; the pages are drawn from the document the bounded
// loader parsed (inspect-pdf.ts).
import { grayscale, PDFDocument, StandardFonts, type PDFImage, type PDFPage } from 'pdf-lib';
import { createAppError, createParamError } from '@/errors/app-error';
import { createPageCopier, embedOriginalPage } from '@/pdf-worker/embed-original-page';
import { findDrawnCorners } from '@/pdf-worker/find-drawn-corners';
import type { CheckedPDF } from '@/pdf-worker/inspect-pdf';
import { boxesOverlap, IDENTITY, multiplyMatrices, type Box, type Matrix, type PageFrame } from '@/pdf-worker/page-frame';
import { decodeBase64 } from '@/crypto/crypto-contract';
import { PDF_PARAM, type ResolvedField, type StampInstructions } from '@/pdf-worker/pdf-worker-contract';
import { checkStampOrder } from '@/pdf-worker/check-stamp-order';
import type { PDFLayout } from '@/pdf-worker/read-pdf-layout';
import {
  chooseStampCorner, drawQRCode, formatHint, formatNumber, formatQRText, HINT_SIZE, listStampRegions, placeStamp, SHRINK_SCALE, type StampCorner,
} from '@/pdf-worker/stamp-corner';
import { LOGO_BLACK_PNG_BASE64, LOGO_GREY_PNG_BASE64 } from '@/pdf-worker/stamp-logos';
import {
  addAppendedSignaturePage, addCoverSheet, addReturnSheet, drawWatermark, readFirstWords, type StampFonts,
} from '@/pdf-worker/stamp-sheets';

export type StampSource = {
  readonly checked: CheckedPDF;
  readonly layout: PDFLayout;
  readonly fields: readonly ResolvedField[];
  readonly instructions: StampInstructions;
};

export type Stamping = {
  readonly document: PDFDocument;
  readonly fonts: StampFonts;
  // The grey logo of the page stamp and the black one of the cover sheet;
  // null when unbranded.
  readonly logo: PDFImage | null;
  readonly blackLogo: PDFImage | null;
  readonly instructions: StampInstructions;
  readonly total: number;
};

export function formatMatrix(matrix: Matrix): string {
  return matrix.map(formatNumber).join(' ');
}

export function addRawContent(document: PDFDocument, page: PDFPage, text: string): void {
  page.node.addContentStream(document.context.register(document.context.flateStream(text)));
}

// pdfjs's text boxes come from font widths, which can fall a little short
// of the drawn glyphs; the white-out covers a point more on each side.
const TAG_PAD = 1;

// The stamp: a white ground, the logo, the hint and the QR code.
function stampPage(stamping: Stamping, page: PDFPage, at: { readonly corner: StampCorner; readonly number: number }): void {
  const code = stamping.instructions.codes[at.number - 1];
  if (code === undefined || stamping.logo === null) throw createAppError('ERR_INTERNAL');
  const placement = placeStamp(at.corner, page.getSize());
  page.drawRectangle({ ...placement.footprint, color: grayscale(1) });
  page.drawImage(stamping.logo, placement.logo);
  const hint = formatHint(code, { number: at.number, total: stamping.total });
  const hintWidth = stamping.fonts.mono.widthOfTextAtSize(hint, HINT_SIZE);
  const hintX = placement.hint.alignRight ? placement.hint.x - hintWidth : placement.hint.x;
  page.drawText(hint, { x: hintX, y: placement.hint.y, size: HINT_SIZE, font: stamping.fonts.mono, color: grayscale(0.5) });
  addRawContent(stamping.document, page, drawQRCode(formatQRText(stamping.instructions.mode, code), placement.qr));
}

export function finishPage(stamping: Stamping, page: PDFPage, stamp: { readonly corner: StampCorner; readonly number: number } | null): void {
  if (stamping.instructions.mode === 'test') drawWatermark(page, stamping.fonts.bold);
  if (stamp !== null && stamping.instructions.branding === 'standard') stampPage(stamping, page, stamp);
}

function readTagBoxes(fields: readonly ResolvedField[], page: number): Box[] {
  return fields.filter((field) => field.source === 'tag' && field.page === page).flatMap((field) => field.tagBoxes);
}

// A page with no free corner is drawn at 96%, anchored top left, to make
// room for the stamp.
export function shrinkMatrix(frame: PageFrame, shrunk: boolean): Matrix {
  return shrunk ? [SHRINK_SCALE, 0, 0, SHRINK_SCALE, 0, (1 - SHRINK_SCALE) * frame.height] : IDENTITY;
}

// Each caller page's transform from field coordinates to its stamped page,
// in page order, for the console to draw fields where the page was drawn.
export function readPageMatrices(corners: readonly { readonly frame: PageFrame; readonly corner: StampCorner | null }[], branded: boolean): Matrix[] {
  return corners.map(({ frame, corner }) => shrinkMatrix(frame, branded && corner === null));
}

// The stamped bytes, and the transform of each of the caller's pages.
export type StampedOutput = { readonly bytes: Uint8Array; readonly matrices: readonly Matrix[] };

// White rectangles over the page's text tags, under the page's shrink;
// empty when the page has none.
export function formatWhiteOut(fields: readonly ResolvedField[], at: { readonly page: number; readonly shrink: Matrix }): string {
  const boxes = readTagBoxes(fields, at.page)
    .map((box) => `${formatNumber(box.x - TAG_PAD)} ${formatNumber(box.y - TAG_PAD)} ${formatNumber(box.width + 2 * TAG_PAD)} ${formatNumber(box.height + 2 * TAG_PAD)} re`);
  return boxes.length === 0 ? '' : `q ${formatMatrix(at.shrink)} cm 1 g\n${boxes.join('\n')}\nf\nQ\n`;
}

// Where the stamp can go on each of the caller's pages: corners free of
// both drawing and text, or null when all four are taken.
export async function chooseCorners(source: StampSource) {
  const drawn = await findDrawnCorners(source.checked.analysisCopy);
  return drawn.map(({ frame, taken }, index) => {
    const textBoxes = source.layout.pages[index]?.textBoxes ?? [];
    const occupied = listStampRegions(frame).map((region, corner) => taken[corner] === true || textBoxes.some((box) => boxesOverlap(box, region)));
    return { frame, corner: chooseStampCorner(occupied) };
  });
}

// firstObject, for the incremental tail, is the first object number the
// new objects may take: the original's next free number.
export async function startStamping(source: StampSource, at: { readonly total: number; readonly firstObject: number }): Promise<Stamping> {
  const document = await PDFDocument.create({ updateMetadata: false });
  document.context.largestObjectNumber = Math.max(document.context.largestObjectNumber, at.firstObject - 1);
  const { total } = at;
  const fonts = {
    regular: await document.embedFont(StandardFonts.Helvetica),
    bold: await document.embedFont(StandardFonts.HelveticaBold),
    mono: await document.embedFont(StandardFonts.Courier),
  };
  const branded = source.instructions.branding === 'standard';
  const logo = branded ? await document.embedPng(decodeBase64(LOGO_GREY_PNG_BASE64)) : null;
  const blackLogo = branded ? await document.embedPng(decodeBase64(LOGO_BLACK_PNG_BASE64)) : null;
  return { document, fonts, logo, blackLogo, instructions: source.instructions, total };
}

// The cover sheet, first in every stamped document.
export function addCover(stamping: Stamping): PDFPage {
  const cover = addCoverSheet(stamping.document, { fonts: stamping.fonts, logo: stamping.blackLogo, imbBars: stamping.instructions.imbBars ?? null, returnAddress: stamping.instructions.returnAddress });
  finishPage(stamping, cover, null);
  return cover;
}

// The sheets after the caller's pages: the appended signature page when
// no field was placed, then the unbranded return sheet.
export function addClosingSheets(stamping: Stamping, source: StampSource): PDFPage[] {
  const sheets: PDFPage[] = [];
  if (source.fields[0]?.source === 'appended') {
    const appended = addAppendedSignaturePage(stamping.document, stamping.fonts);
    finishPage(stamping, appended, { corner: 'bottom_right', number: stamping.total });
    sheets.push(appended);
  }
  if (source.instructions.branding === 'unbranded' && source.instructions.reference !== null) {
    const firstWords = source.layout.pages.map((page) => readFirstWords(page.text));
    const sheet = addReturnSheet(stamping.document, { fonts: stamping.fonts, reference: source.instructions.reference, firstWords });
    finishPage(stamping, sheet, null);
    sheets.push(sheet);
  }
  return sheets;
}

// One page code per page the signer returns, or none and a reference.
export function checkInstructions(instructions: StampInstructions, total: number): void {
  const fits = instructions.branding === 'standard'
    ? instructions.codes.length === total && instructions.reference === null
    : instructions.codes.length === 0 && instructions.reference !== null;
  if (!fits) throw createParamError('ERR_PDF_UNPROCESSABLE', PDF_PARAM);
}

// The states each page of a rewrite pushes before the caller's form, from
// pdf.js's own operator list (check-stamp-order.ts). A page no number of
// pushes within the limit makes safe is refused, at upload (/inspect) and
// at create (/fields), whose answer the API passes to /stamp.
export async function readRewritePushes(checked: CheckedPDF): Promise<readonly number[]> {
  const stampOrder = await checkStampOrder(checked.document, false);
  if ('reason' in stampOrder) throw createParamError('ERR_PDF_UNPROCESSABLE', PDF_PARAM);
  return stampOrder.pushes;
}

// surplus: /fields's pushes for this document, one per page.
export async function stampPDF(source: StampSource, surplus: readonly number[]): Promise<StampedOutput> {
  const original = source.checked.document;
  if (surplus.length !== original.getPageCount()) throw createParamError('ERR_PDF_UNPROCESSABLE', PDF_PARAM);
  const appended = source.fields[0]?.source === 'appended';
  const total = original.getPageCount() + (appended ? 1 : 0);
  checkInstructions(source.instructions, total);
  const corners = await chooseCorners(source);
  const stamping = await startStamping(source, { total, firstObject: 0 });
  const { document } = stamping;
  const branded = source.instructions.branding === 'standard';
  addCover(stamping);
  const copier = createPageCopier(original, document);
  original.getPages().forEach((sourcePage, index) => {
    const placed = corners[index];
    if (placed === undefined) throw createAppError('ERR_INTERNAL');
    const { frame } = placed;
    const shrink = shrinkMatrix(frame, branded && placed.corner === null);
    const page = document.addPage([frame.width, frame.height]);
    const name = page.node.newXObject('PfpPage', embedOriginalPage(copier, sourcePage, frame));
    const whiteOutText = formatWhiteOut(source.fields, { page: index + 1, shrink });
    const pushes = surplus[index] ?? 0;
    addRawContent(document, page, `q ${formatMatrix(multiplyMatrices(frame.matrix, shrink))} cm ${'q '.repeat(pushes)}${name.toString()} Do ${'Q '.repeat(pushes + 1)}\n${whiteOutText}`);
    finishPage(stamping, page, { corner: placed.corner ?? 'bottom_right', number: index + 1 });
  });
  addClosingSheets(stamping, source);
  const bytes = await document.save({ useObjectStreams: true, addDefaultPage: false, updateFieldAppearances: false });
  return { bytes, matrices: readPageMatrices(corners, branded) };
}
