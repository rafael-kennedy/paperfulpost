// The intake's door for the staff Worker: the server-side QR decoder, and
// the intake page, its sandboxed renderer and its JSON routes
// (intake-routes.ts), which the staff app mounts behind Access and
// sign-in.
import { prepareZXingModule, readBarcodes, type ZXingModuleOverrides, type ZXingReaderModule } from 'zxing-wasm/reader';
import { createIntakeRoutes } from '@/intake/intake-routes';

export type QRDecoder = (png: Uint8Array) => Promise<string[]>;

// Server-side decode of a crop the browser sent: the server never trusts
// the text the browser claims; it decodes the PNG itself with zxing-wasm
// and uses only what it decoded. The zxing module is prepared once, on
// first use, with the given overrides (wasmBinary in Node, instantiateWasm
// in a Worker), since a Worker imports the wasm as a compiled module and
// Node tests read the file.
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

// The intake's routes as a sub-app for the staff app to mount with
// app.route('/', ...), after its own checks.
export function createStaffIntakeRoutes() {
  return createIntakeRoutes();
}
