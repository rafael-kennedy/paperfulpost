// One synthetic page with a {{sign}} tag, for the browser tests.
import { PDFDocument, StandardFonts } from 'pdf-lib';

export async function makeSamplePDF(): Promise<Uint8Array<ArrayBuffer>> {
  const document = await PDFDocument.create();
  const font = await document.embedFont(StandardFonts.TimesRoman);
  const page = document.addPage([612, 792]);
  page.drawText('Example Holdings Test Co: synthetic agreement', { x: 72, y: 700, size: 18, font });
  for (let line = 0; line < 12; line += 1) page.drawText(`Clause ${String(line + 1)}: the parties agree to these synthetic terms.`, { x: 72, y: 660 - line * 18, size: 11, font });
  page.drawText('Signature: {{sign}}', { x: 72, y: 300, size: 12, font });
  return new Uint8Array(await document.save());
}
