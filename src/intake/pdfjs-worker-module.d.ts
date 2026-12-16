// pdfjs-dist ships no types for its worker module. The renderer only
// hands its handler to pdfjs's main-thread fallback (render-scan-browser.ts).
declare module 'pdfjs-dist/build/pdf.worker.mjs' {
  export const WorkerMessageHandler: unknown;
}
