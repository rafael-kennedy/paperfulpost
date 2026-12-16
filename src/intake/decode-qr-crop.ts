// Server-side decode of a crop the browser sent (plan 0002, unit 5p,
// Intake sequence step 2): the server never trusts the text the browser
// claims; it decodes the PNG itself with zxing-wasm and uses only what it
// decoded. The wasm comes from the caller, since a Worker imports it as a
// compiled module and Node tests read the file.
import { prepareZXingModule, readBarcodes, type ZXingModuleOverrides, type ZXingReaderModule } from 'zxing-wasm/reader';

import { createParamError } from '@/errors/app-error';

// A QR crop needs no more than this a side: a stamped code is about 200
// pixels at the renderer's 144 dpi. zxing decodes the whole image, so a
// larger one is refused before it decodes (verify-20, V20-3).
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

export type QRDecoder = (png: Uint8Array) => Promise<string[]>;

// A decoder over a zxing module prepared once, on first use, with the
// given overrides (wasmBinary in Node, instantiateWasm in a Worker).
export function createQRDecoder(overrides: ZXingModuleOverrides): QRDecoder {
  let prepared: Promise<ZXingReaderModule> | null = null;
  return async (png) => {
    prepared ??= prepareZXingModule({ overrides, fireImmediately: true });
    await prepared;
    const results = await readBarcodes(new Uint8Array(png), { formats: ['QRCode'], tryHarder: true, maxNumberOfSymbols: 2 });
    return results.filter((result) => result.isValid).map((result) => result.text);
  };
}

// The Worker's overrides: the compiled module from the bundle's wasm
// import, instantiated with the imports emscripten passes.
export function compiledModuleOverrides(module: WebAssembly.Module): ZXingModuleOverrides {
  return {
    instantiateWasm: (imports: WebAssembly.Imports, receive: (instance: WebAssembly.Instance, module: WebAssembly.Module) => void) => {
      void WebAssembly.instantiate(module, imports).then((instance) => {
        receive(instance, module);
      });
      return {};
    },
  };
}
