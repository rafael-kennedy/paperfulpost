// The pages stamping adds around the caller's: the cover sheet, the appended signature page, the unbranded
// return sheet, and the test-mode watermark on every page.
// Every word is a copy key (src/copy/copy-shared.ts) except the
// watermark, whose text is fixed, and the return address, which the API sends. US Letter, since only the fake mail
// provider exists and the cover sheet's address window is a US #10 envelope's.
import { degrees, grayscale, type PDFFont, type PDFImage, type PDFPage, type PDFDocument } from 'pdf-lib';
import { readCopy } from '@/copy/copy-shared';
import { APPENDED_FIELD } from '@/pdf-worker/pdf-worker-contract';
import { INCH, LETTER, LOGO_ASPECT } from '@/pdf-worker/stamp-corner';

const WATERMARK_TEXT = 'TEST: DO NOT MAIL';

export type StampFonts = { readonly regular: PDFFont; readonly bold: PDFFont; readonly mono: PDFFont };

// Standard 14 fonts set text in WinAnsi; anything else becomes "?", so a
// page's first words in another script cannot fail the stamp.
function toWinAnsi(text: string): string {
  return text.replace(/[^\x20-\x7e]/gu, '?');
}

function wrapText(text: string, font: PDFFont, layout: { readonly size: number; readonly width: number }): string[] {
  const lines: string[] = [];
  for (const paragraph of text.split('\n').map(toWinAnsi)) {
    let line = '';
    for (const word of paragraph.split(/\s+/u).filter((part) => part !== '')) {
      const next = line === '' ? word : `${line} ${word}`;
      if (line !== '' && font.widthOfTextAtSize(next, layout.size) > layout.width) {
        lines.push(line);
        line = word;
      } else {
        line = next;
      }
    }
    lines.push(line);
  }
  return lines;
}

// Lines of text from top down; returns the y below the last line.
function drawLines(page: PDFPage, lines: readonly string[], at: { readonly x: number; readonly y: number; readonly font: PDFFont; readonly size: number }): number {
  let y = at.y;
  for (const line of lines) {
    page.drawText(line, { x: at.x, y, font: at.font, size: at.size, color: grayscale(0) });
    y -= at.size * 1.4;
  }
  return y;
}

// Across the page's diagonal, under the stamp, light enough to read
// through.
export function drawWatermark(page: PDFPage, font: PDFFont): void {
  const { width, height } = page.getSize();
  const angle = Math.atan2(height, width);
  const size = Math.min(width, height) / 9;
  const textWidth = font.widthOfTextAtSize(WATERMARK_TEXT, size);
  const cos = Math.cos(angle);
  const sin = Math.sin(angle);
  const x = width / 2 - (textWidth / 2) * cos + (size / 3) * sin;
  const y = height / 2 - (textWidth / 2) * sin - (size / 3) * cos;
  page.drawText(WATERMARK_TEXT, { x, y, size, font, color: grayscale(0.45), opacity: 0.3, rotate: degrees((angle * 180) / Math.PI) });
}

// USPS-B-3200 dimensions, in points: 22 bars an inch, each 0.02in wide, a
// 0.145in full bar with a 0.048in tracker in its middle.
const IMB = { pitch: INCH / 22, width: 0.02 * INCH, full: 0.145 * INCH, tracker: 0.048 * INCH } as const;

function drawImb(page: PDFPage, bars: string, at: { readonly x: number; readonly y: number }): void {
  const reach = (IMB.full - IMB.tracker) / 2;
  for (let index = 0; index < bars.length; index += 1) {
    const bar = bars.charAt(index);
    const bottom = bar === 'D' || bar === 'F' ? at.y : at.y + reach;
    const top = bar === 'A' || bar === 'F' ? at.y + IMB.full : at.y + reach + IMB.tracker;
    page.drawRectangle({ x: at.x + index * IMB.pitch, y: bottom, width: IMB.width, height: top - bottom, color: grayscale(0) });
  }
}

type CoverSheet = { readonly fonts: StampFonts; readonly logo: PDFImage | null; readonly imbBars: string | null; readonly returnAddress: readonly string[] };

// The cover sheet: the logo in black (not when unbranded), our address
// (MAIL_FROM_ADDRESS, from the stamp instructions)
// where a #10 window shows it, inside a cut line for a plain envelope, and
// the mailing instructions. The Intelligent Mail barcode sits above the
// address once there is a Mailer ID.
export function addCoverSheet(document: PDFDocument, sheet: CoverSheet): PDFPage {
  const page = document.addPage([LETTER.width, LETTER.height]);
  const { fonts, logo } = sheet;
  if (logo !== null) page.drawImage(logo, { x: INCH, y: LETTER.height - INCH, width: 1.6 * INCH, height: 1.6 * INCH * LOGO_ASPECT });
  drawLines(page, [toWinAnsi(readCopy('COPY_COVER_TITLE'))], { x: INCH, y: LETTER.height - 1.55 * INCH, font: fonts.bold, size: 14 });
  const window = { x: 0.875 * INCH, y: LETTER.height - 3.1 * INCH, width: 4.5 * INCH, height: 1.125 * INCH };
  page.drawRectangle({ ...window, borderColor: grayscale(0.4), borderWidth: 0.75, borderDashArray: [4, 3] });
  page.drawText(toWinAnsi(readCopy('COPY_COVER_CUT_LINE')), { x: window.x, y: window.y + window.height + 4, size: 7, font: fonts.regular, color: grayscale(0.4) });
  if (sheet.imbBars !== null) drawImb(page, sheet.imbBars, { x: window.x + 18, y: window.y + window.height - 6 - IMB.full });
  const addressDrop = sheet.imbBars === null ? 22 : 30;
  drawLines(page, sheet.returnAddress.map(toWinAnsi), { x: window.x + 18, y: window.y + window.height - addressDrop, font: fonts.regular, size: 11 });
  drawLines(page, wrapText(readCopy('COPY_COVER_INSTRUCTIONS'), fonts.regular, { size: 11, width: LETTER.width - 2 * INCH }), {
    x: INCH, y: window.y - 0.6 * INCH, font: fonts.regular, size: 11,
  });
  return page;
}

// The signature page appended when the caller placed no field: one line
// at the appended field (APPENDED_FIELD) with its label below.
export function addAppendedSignaturePage(document: PDFDocument, fonts: StampFonts): PDFPage {
  const page = document.addPage([LETTER.width, LETTER.height]);
  const { x, y, width } = APPENDED_FIELD;
  page.drawLine({ start: { x, y }, end: { x: x + width, y }, thickness: 0.75, color: grayscale(0) });
  page.drawText(toWinAnsi(readCopy('COPY_APPENDED_SIGNATURE_LABEL')), { x, y: y - 14, size: 9, font: fonts.regular, color: grayscale(0) });
  return page;
}

// The reference in groups of four, as 7K3Q-X9M2-...
export function formatReference(reference: string): string {
  return reference.match(/.{1,4}/gu)?.join('-') ?? reference;
}

// The unbranded return sheet: heading, the
// request's reference, and each page with its first words.
export function addReturnSheet(document: PDFDocument, sheet: { readonly fonts: StampFonts; readonly reference: string; readonly firstWords: readonly string[] }): PDFPage {
  const page = document.addPage([LETTER.width, LETTER.height]);
  const { fonts } = sheet;
  const left = INCH;
  let y = drawLines(page, [toWinAnsi(readCopy('COPY_RETURN_SHEET_TITLE'))], { x: left, y: LETTER.height - INCH, font: fonts.bold, size: 16 }) - 6;
  y = drawLines(page, wrapText(readCopy('COPY_RETURN_SHEET_INTRO'), fonts.regular, { size: 10, width: LETTER.width - 2 * INCH }), { x: left, y, font: fonts.regular, size: 10 }) - 8;
  y = drawLines(page, [toWinAnsi(readCopy('COPY_RETURN_SHEET_REFERENCE'))], { x: left, y, font: fonts.bold, size: 10 });
  y = drawLines(page, [formatReference(sheet.reference)], { x: left, y: y - 2, font: fonts.mono, size: 14 }) - 8;
  y = drawLines(page, [toWinAnsi(readCopy('COPY_RETURN_SHEET_PAGES'))], { x: left, y, font: fonts.bold, size: 10 });
  const total = sheet.firstWords.length;
  sheet.firstWords.forEach((words, index) => {
    const label = toWinAnsi(readCopy('COPY_RETURN_SHEET_PAGE_OF', { page: index + 1, total }));
    page.drawText(label, { x: left, y, size: 10, font: fonts.regular, color: grayscale(0) });
    page.drawText(toWinAnsi(words), { x: left + 0.9 * INCH, y, size: 10, font: fonts.regular, color: grayscale(0) });
    y -= 14;
  });
  drawLines(page, wrapText(readCopy('COPY_RETURN_SHEET_CLOSING'), fonts.regular, { size: 10, width: LETTER.width - 2 * INCH }), { x: left, y: y - 8, font: fonts.regular, size: 10 });
  return page;
}

// A page's first words for the return sheet, at most six and 48
// characters.
export function readFirstWords(text: string): string {
  const words = text.split(/\s+/u).filter((word) => word !== '').slice(0, 6).join(' ');
  return words.length > 48 ? `${words.slice(0, 48)} ...` : `${words} ...`;
}
