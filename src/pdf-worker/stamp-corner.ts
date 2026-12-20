// Where the stamp goes and how its QR code is drawn (plan 0001, The
// stamped document): a QR code 0.42 inch square, 0.42 inch from both
// edges of a corner, with the grey logo (0.64 inch wide) beside it above
// a 5.5 point hint. Bottom right first, then bottom left, top right, top
// left; with all four taken the page shrinks to 96% and the stamp goes
// bottom right. Everything here is in displayed space, in points.
import { create } from 'qrcode';
import { createAppError } from '@/errors/app-error';
import type { Box } from '@/pdf-worker/page-frame';

export const INCH = 72;
export const LETTER = { width: 612, height: 792 } as const;
const QR_SIZE = 0.42 * INCH;
const MARGIN = 0.42 * INCH;
const LOGO_WIDTH = 0.64 * INCH;
// The logo PNG is 384 by 93 pixels (stamp-logos.ts).
export const LOGO_ASPECT = 93 / 384;
const LOGO_HEIGHT = LOGO_WIDTH * LOGO_ASPECT;
export const HINT_SIZE = 5.5;
const GAP = 4;
// Room kept clear around the stamp.
const CLEARANCE = 6;
// QR version 2 is 25 by 25 modules, about 5 scanner pixels a module at
// 300 dpi; "PT" or "PL" and a 26-character code fit it at level Q.
const QR_MODULES = 25;
export const SHRINK_SCALE = 0.96;

const STAMP_CORNERS = ['bottom_right', 'bottom_left', 'top_right', 'top_left'] as const;
export type StampCorner = (typeof STAMP_CORNERS)[number];

export type StampPlacement = {
  readonly qr: Box;
  readonly logo: Box;
  // The hint's baseline start, and whether it is set right-aligned to x.
  readonly hint: { readonly x: number; readonly y: number; readonly alignRight: boolean };
  // What the stamp covers, painted white first.
  readonly footprint: Box;
};

export function placeStamp(corner: StampCorner, page: { readonly width: number; readonly height: number }): StampPlacement {
  const right = corner === 'bottom_right' || corner === 'top_right';
  const bottom = corner === 'bottom_right' || corner === 'bottom_left';
  const qrX = right ? page.width - MARGIN - QR_SIZE : MARGIN;
  const qrY = bottom ? MARGIN : page.height - MARGIN - QR_SIZE;
  const sideX = right ? qrX - GAP - LOGO_WIDTH : qrX + QR_SIZE + GAP;
  const footprintX = right ? sideX : qrX;
  return {
    qr: { x: qrX, y: qrY, width: QR_SIZE, height: QR_SIZE },
    logo: { x: sideX, y: qrY + QR_SIZE - LOGO_HEIGHT, width: LOGO_WIDTH, height: LOGO_HEIGHT },
    hint: { x: right ? qrX - GAP : sideX, y: qrY + 1, alignRight: right },
    footprint: { x: footprintX - 2, y: qrY - 2, width: QR_SIZE + GAP + LOGO_WIDTH + 4, height: QR_SIZE + 4 },
  };
}

// The area that must be free of content for each corner, in
// STAMP_CORNERS order.
export function listStampRegions(page: { readonly width: number; readonly height: number }): Box[] {
  return STAMP_CORNERS.map((corner) => {
    const { footprint } = placeStamp(corner, page);
    return { x: footprint.x - CLEARANCE, y: footprint.y - CLEARANCE, width: footprint.width + 2 * CLEARANCE, height: footprint.height + 2 * CLEARANCE };
  });
}

// The first free corner, or null when all four are taken.
export function chooseStampCorner(taken: readonly boolean[]): StampCorner | null {
  return STAMP_CORNERS.find((_corner, index) => taken[index] !== true) ?? null;
}

export function formatNumber(value: number): string {
  return Number(value.toFixed(3)).toString();
}

// The text a page's QR code holds: the mode letter pair and the code.
export function formatQRText(mode: 'test' | 'live', code: string): string {
  return `${mode === 'live' ? 'PL' : 'PT'}${code}`;
}

// The QR code as content operators: one black fill of a rectangle per
// run of dark modules in a row, the first row at the top.
export function drawQRCode(text: string, box: Box): string {
  const qr = create(text, { errorCorrectionLevel: 'Q' });
  const size = qr.modules.size;
  if (size !== QR_MODULES) throw createAppError('ERR_INTERNAL');
  const module = box.width / size;
  const rects: string[] = [];
  for (let row = 0; row < size; row += 1) {
    const y = box.y + (size - 1 - row) * module;
    for (let column = 0; column < size;) {
      if (!qr.modules.get(row, column)) {
        column += 1;
        continue;
      }
      let end = column;
      while (end < size && qr.modules.get(row, end)) end += 1;
      rects.push(`${formatNumber(box.x + column * module)} ${formatNumber(y)} ${formatNumber((end - column) * module)} ${formatNumber(module)} re`);
      column = end;
    }
  }
  return `q 0 g\n${rects.join('\n')}\nf\nQ\n`;
}

// The hint beside the QR code: the code's first 8 characters and the
// page's place, as 7K3Q-X9M2  2/3.
export function formatHint(code: string, page: { readonly number: number; readonly total: number }): string {
  return `${code.slice(0, 4)}-${code.slice(4, 8)}  ${page.number}/${page.total}`;
}

