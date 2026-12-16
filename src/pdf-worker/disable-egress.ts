// The pdf Worker parses hostile PDFs, so it sends nothing out (verify-11,
// V11-5). It has no bindings, but a Worker's global fetch and connect
// reach the internet. Imported first in pdf-worker.ts, so fetch is
// replaced before pdf-lib or pdfjs load and could keep the original;
// cloudflare:sockets, the only source of connect, is never imported
// (dependency-cruiser, pdf-worker-sends-nothing). Defence in depth, not a
// boundary: code that subverted the parser could still find another way.
export function blockedFetch(): never {
  throw new TypeError('The pdf Worker makes no outbound requests.');
}

globalThis.fetch = blockedFetch;
