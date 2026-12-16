// Server-side decode of a crop the browser sent (plan 0002, unit 5p,
// Intake sequence step 2): the server never trusts the text the browser
// claims; it decodes the PNG itself with zxing-wasm and uses only what it
// decoded. The wasm comes from the caller, since a Worker imports it as a
// compiled module and Node tests read the file.
import { prepareZXingModule, readBarcodes, type ZXingModuleOverrides, type ZXingReaderModule } from 'zxing-wasm/reader';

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
