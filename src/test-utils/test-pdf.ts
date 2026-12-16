// Synthetic PDFs for tests, built with pdf-lib: blank Letter pages with a
// line of placeholder text. Never a real document.
import { PDFDocument, StandardFonts } from 'pdf-lib';

export async function buildTestPDF(pageCount: number): Promise<Uint8Array> {
  const document = await PDFDocument.create();
  const font = await document.embedFont(StandardFonts.Helvetica);
  for (let page = 1; page <= pageCount; page += 1) {
    document.addPage([612, 792]).drawText(`Synthetic test page ${String(page)}`, { x: 72, y: 720, size: 12, font });
  }
  return document.save();
}

export function pdfBlob(bytes: Uint8Array): Blob {
  return new Blob([new Uint8Array(bytes)], { type: 'application/pdf' });
}
