// The one fetch guard for every caller-supplied URL (plan 0002, unit 2,
// R1-7): file-by-URL, and webhook delivery (unit 4, which follows no
// redirect). HTTPS on port 443
// only; no IP literals, single-label or reserved hosts, credentials or our
// own domains; redirects followed by hand, each hop checked again, at most
// 3; a streaming byte cap; one 10 second deadline for the whole fetch.
// Workers cannot see resolved addresses, so this guard relies on Workers
// egress never reaching private networks. The static IP relay can, so it
// adds address checks of its own (relay-guard.ts). The plan names this
// file safe-fetch.ts; it is the fetch feature's contract instead, because
// files and webhooks are other features (conventions rule 12).
import { createAppError } from '@/errors/app-error';

export const FETCH_TIMEOUT_MS = 10_000;
export const FETCH_MAX_REDIRECTS = 3;
const MAX_URL_LENGTH = 2048;

// Hosts that are ours, with every subdomain. The Worker adds the hosts of
// its configured origins.
export const PAPERFUL_HOSTS = ['paperfulpost.com'] as const;

// Special-use names (RFC 6761, RFC 6762, RFC 8375, RFC 7686) and common
// private suffixes: none of them is a public host.
const RESERVED_SUFFIXES = ['localhost', 'local', 'internal', 'intranet', 'lan', 'home.arpa', 'arpa', 'onion', 'invalid', 'test', 'example'];

export type FetchGuardOptions = { readonly ownHosts: readonly string[] };

function matchesSuffix(host: string, suffix: string): boolean {
  return host === suffix || host.endsWith(`.${suffix}`);
}

function isIPLiteral(host: string): boolean {
  // The URL parser turns every IPv4 spelling (hex, octal, short) into
  // dotted quads and keeps IPv6 in brackets.
  return host.startsWith('[') || /^[0-9.]+$/u.test(host);
}

function readHost(url: URL): string {
  return url.hostname.toLowerCase().replace(/\.$/u, '');
}

// A public host name: not an IP literal, not a single label, not
// reserved and not ours.
function isAllowedHost(host: string, options: FetchGuardOptions): boolean {
  return host.includes('.')
    && !isIPLiteral(host)
    && !RESERVED_SUFFIXES.some((suffix) => matchesSuffix(host, suffix))
    && ![...PAPERFUL_HOSTS, ...options.ownHosts].some((own) => matchesSuffix(host, own.toLowerCase()));
}

// Returns the parsed URL, or throws ERR_URL_REFUSED.
export function checkCallerURL(raw: string, options: FetchGuardOptions): URL {
  if (raw.length > MAX_URL_LENGTH || !URL.canParse(raw)) throw createAppError('ERR_URL_REFUSED');
  const url = new URL(raw);
  const plainHTTPS = url.protocol === 'https:' && url.port === '' && url.username === '' && url.password === '';
  if (!plainHTTPS || !isAllowedHost(readHost(url), options)) throw createAppError('ERR_URL_REFUSED');
  return url;
}

export type GuardedResponse = {
  readonly status: number;
  readonly headers: Headers;
  readonly bytes: Uint8Array;
  // More bytes followed the cap; the stream was cancelled, not read.
  readonly truncated: boolean;
};

export type SafeFetchOptions = FetchGuardOptions & {
  readonly fetcher: (request: Request) => Promise<Response>;
  readonly maxBytes: number;
  readonly init?: { readonly method: 'GET' | 'POST'; readonly headers?: Readonly<Record<string, string>>; readonly body?: Uint8Array };
  readonly timeoutMs?: number;
  // refuse: a redirect is the answer, not followed (webhook delivery, unit
  // 4: a signed body never goes to a host the account did not register).
  readonly redirects?: 'follow' | 'refuse';
};

const REDIRECT_STATUSES = new Set([301, 302, 303, 307, 308]);

// Reads at most maxBytes and cancels the rest, so a huge or endless body
// is never buffered.
async function readCapped(response: Response, maxBytes: number): Promise<{ bytes: Uint8Array; truncated: boolean }> {
  if (response.body === null) return { bytes: new Uint8Array(0), truncated: false };
  const declared = Number(response.headers.get('content-length') ?? 'NaN');
  if (Number.isFinite(declared) && declared > maxBytes) {
    await response.body.cancel();
    return { bytes: new Uint8Array(0), truncated: true };
  }
  const reader = response.body.getReader();
  const parts: Uint8Array[] = [];
  let total = 0;
  for (;;) {
    const next = await reader.read();
    if (next.done) break;
    total += next.value.length;
    if (total > maxBytes) {
      await reader.cancel();
      return { bytes: joinParts(parts, total - next.value.length), truncated: true };
    }
    parts.push(next.value);
  }
  return { bytes: joinParts(parts, total), truncated: false };
}

function joinParts(parts: readonly Uint8Array[], total: number): Uint8Array {
  const joined = new Uint8Array(total);
  let offset = 0;
  for (const part of parts) {
    joined.set(part, offset);
    offset += part.length;
  }
  return joined;
}

async function fetchOneHop(options: SafeFetchOptions, url: URL, signal: AbortSignal): Promise<Response> {
  const init = options.init ?? { method: 'GET' };
  const request = new Request(url, {
    method: init.method,
    headers: init.headers ?? {},
    ...(init.body === undefined ? {} : { body: new Uint8Array(init.body) }),
    redirect: 'manual',
    signal,
  });
  try {
    return await options.fetcher(request);
  } catch (error) {
    throw createAppError('ERR_URL_FETCH_FAILED', error);
  }
}

// The next URL of a redirect, checked like the first; null when the
// response is not a redirect.
function readRedirect(response: Response, current: URL, options: FetchGuardOptions): URL | null {
  if (!REDIRECT_STATUSES.has(response.status)) return null;
  const location = response.headers.get('location');
  if (location === null || !URL.canParse(location, current)) throw createAppError('ERR_URL_FETCH_FAILED');
  return checkCallerURL(new URL(location, current).toString(), options);
}

// The final response after the guarded redirects.
async function fetchFinal(raw: string, options: SafeFetchOptions, signal: AbortSignal): Promise<Response> {
  let url = checkCallerURL(raw, options);
  for (let hop = 0; ; hop += 1) {
    const response = await fetchOneHop(options, url, signal);
    const next = options.redirects === 'refuse' ? null : readRedirect(response, url, options);
    if (next === null) return response;
    await response.body?.cancel();
    if (hop >= FETCH_MAX_REDIRECTS) throw createAppError('ERR_URL_FETCH_FAILED');
    url = next;
  }
}

export async function safeFetch(raw: string, options: SafeFetchOptions): Promise<GuardedResponse> {
  const controller = new AbortController();
  const timer = setTimeout(() => {
    controller.abort();
  }, options.timeoutMs ?? FETCH_TIMEOUT_MS);
  try {
    const response = await fetchFinal(raw, options, controller.signal);
    const read = await readCapped(response, options.maxBytes).catch((error: unknown) => {
      throw createAppError('ERR_URL_FETCH_FAILED', error);
    });
    return { status: response.status, headers: response.headers, ...read };
  } finally {
    clearTimeout(timer);
  }
}

export type GuardedStream = {
  readonly status: number;
  // The body, under the same deadline, which runs until the body ends. A
  // read that fails, the deadline included, errors with
  // ERR_URL_FETCH_FAILED. The caller counts bytes against its own cap.
  readonly body: ReadableStream<Uint8Array>;
  // The declared length is over maxBytes; the body was cancelled.
  readonly truncated: boolean;
};

// As safeFetch, for a body too large to hold (plan 0002, Revision:
// streaming upload and incremental stamping): the caller reads the body
// as a stream.
export async function safeFetchStream(raw: string, options: SafeFetchOptions): Promise<GuardedStream> {
  const controller = new AbortController();
  const timer = setTimeout(() => {
    controller.abort();
  }, options.timeoutMs ?? FETCH_TIMEOUT_MS);
  const stop = () => {
    clearTimeout(timer);
  };
  try {
    const response = await fetchFinal(raw, options, controller.signal);
    const declared = Number(response.headers.get('content-length') ?? 'NaN');
    if (response.body === null || (Number.isFinite(declared) && declared > options.maxBytes)) {
      await response.body?.cancel();
      stop();
      return { status: response.status, body: new Response(new Uint8Array(0)).body ?? new ReadableStream(), truncated: response.body !== null };
    }
    const reader = response.body.getReader();
    const body = new ReadableStream<Uint8Array>({
      pull: async (stream) => {
        const next = await reader.read().catch((error: unknown) => {
          stop();
          throw createAppError('ERR_URL_FETCH_FAILED', error);
        });
        if (next.done) {
          stop();
          stream.close();
        } else {
          stream.enqueue(next.value);
        }
      },
      cancel: async () => {
        stop();
        await reader.cancel();
      },
    });
    return { status: response.status, body, truncated: false };
  } catch (error) {
    stop();
    throw error;
  }
}
