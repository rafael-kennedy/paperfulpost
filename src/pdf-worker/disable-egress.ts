// The pdf Worker parses hostile PDFs, so it sends nothing out (verify-11,
// V11-5). It has no bindings, but a Worker's global fetch and connect
// reach the internet. Imported first in pdf-worker.ts, so fetch is
// replaced before pdf-lib or pdfjs load and could keep the original.
// The other doors are modules: cloudflare:sockets, and with nodejs_compat
// node:net, node:tls, node:http and node:https (verify-12, V12-3). The
// pdf Worker runs without nodejs_compat, and none of them is imported
// (dependency-cruiser, pdf-worker-sends-nothing). Defence in depth, not a
// boundary: code that subverted the parser could still find another way.
export function blockedFetch(): never {
  throw new TypeError('The pdf Worker makes no outbound requests.');
}

globalThis.fetch = blockedFetch;
