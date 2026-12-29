// The size check on a crop the browser sent, before the server decodes it
// (createQRDecoder in intake-contract.ts).
import { createParamError } from '@/errors/app-error';

// A QR crop needs no more than this a side: a stamped code is about 200
// pixels at the renderer's 144 dpi. zxing decodes the whole image, so a
// larger one is refused before it decodes.
const MAX_CROP_SIDE = 2_000;
const PNG_SIGNATURE = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];

function readUint32(bytes: Uint8Array, offset: number): number {
  return (((bytes[offset] ?? 0) << 24) >>> 0) + ((bytes[offset + 1] ?? 0) << 16) + ((bytes[offset + 2] ?? 0) << 8) + (bytes[offset + 3] ?? 0);
}

// A crop must be a PNG whose IHDR (its first chunk) is within the cap;
// anything else is refused with ERR_FILE_TOO_LARGE or
// ERR_UNSUPPORTED_MEDIA_TYPE, param crops.
export function checkCropSize(png: Uint8Array): void {
  const isPNG = PNG_SIGNATURE.every((byte, index) => png[index] === byte) && String.fromCharCode(...png.subarray(12, 16)) === 'IHDR';
  if (!isPNG) throw createParamError('ERR_UNSUPPORTED_MEDIA_TYPE', 'crops');
  const width = readUint32(png, 16);
  const height = readUint32(png, 20);
  if (width > MAX_CROP_SIDE || height > MAX_CROP_SIDE) throw createParamError('ERR_FILE_TOO_LARGE', 'crops');
}
