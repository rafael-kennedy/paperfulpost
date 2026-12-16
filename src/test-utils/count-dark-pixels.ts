// What pdf.js paints, not what its text layer reports: a page rendered
// with pdf.js (through unpdf) onto @napi-rs/canvas at 72 dpi, and the
// dark pixels counted in a box, over white. Text extraction keeps its own
// graphics state, so a state the canvas leaks (a surplus Q popping saves
// outside a form, plan 0002 verify-24) shows only here.
import * as canvasModule from '@napi-rs/canvas';
import { renderPageAsImage } from 'unpdf';

// In displayed points, from the page's bottom left.
export type PixelBox = { readonly x: number; readonly y: number; readonly width: number; readonly height: number };

export async function countDarkPixels(bytes: Uint8Array, pageNumber: number, box: PixelBox): Promise<number> {
  const png = await renderPageAsImage(bytes.slice(), pageNumber, { canvasImport: async () => canvasModule, scale: 1 });
  const image = await canvasModule.loadImage(png);
  const canvas = canvasModule.createCanvas(image.width, image.height);
  const context = canvas.getContext('2d');
  context.drawImage(image, 0, 0);
  const top = image.height - (box.y + box.height);
  const { data } = context.getImageData(box.x, top, box.width, box.height);
  let dark = 0;
  for (let at = 0; at < data.length; at += 4) {
    // Composited over white: transparent is white.
    const alpha = (data[at + 3] ?? 0) / 255;
    const gray = ((data[at] ?? 255) + (data[at + 1] ?? 255) + (data[at + 2] ?? 255)) / 3;
    if (gray * alpha + 255 * (1 - alpha) < 128) dark += 1;
  }
  return dark;
}
