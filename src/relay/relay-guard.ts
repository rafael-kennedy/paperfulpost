// The static IP relay's guard (plan 0002, unit 2, R2-14). The relay is the
// one component that can reach private networks, so before each hop it
// resolves the host itself, refuses the hop if any answer is private,
// loopback, link-local, CGNAT, multicast, reserved or unspecified (IPv4
// and IPv6, IPv4-mapped and NAT64 forms included), and then connects to
// the address it checked, sending the original Host header and TLS server
// name. A DNS answer that changes between check and connect (rebinding)
// has nothing to swap: the connection never resolves the name again.
// Redirects are resolved and checked again per hop. Unit 4 runs this in
// the relay's container and supplies the connector there.
import { createAppError } from '@/errors/app-error';
import { checkCallerURL, FETCH_MAX_REDIRECTS, type FetchGuardOptions } from '@/fetch/fetch-contract';

export type RelayResolver = (hostname: string) => Promise<readonly string[]>;

// Opens a TLS connection to address (never resolving hostname again), with
// hostname as the TLS server name and the Host header (fetch forbids
// setting Host on a Request, so the connector sets it), sends the request
// and returns the response, read in full, without following redirects. It
// drops the connection and rejects once signal aborts.
export type RelayConnector = (target: { readonly address: string; readonly hostname: string; readonly request: Request; readonly signal: AbortSignal }) => Promise<Response>;

// The whole exchange, every hop from the first lookup to the last byte of
// the answer, ends after this (unit 4, verify-17 V17-3).
export const RELAY_DEADLINE_MS = 10_000;

export type RelayOptions = FetchGuardOptions & {
  readonly resolve: RelayResolver;
  readonly connect: RelayConnector;
  // refuse: a redirect is the answer, not followed (webhook delivery: a
  // signed body never goes to a host the account did not register).
  readonly redirects?: 'follow' | 'refuse';
  readonly deadlineMs?: number;
};

type CIDR = readonly [prefix: readonly number[], bits: number];

const BLOCKED_V4: readonly CIDR[] = [
  [[0, 0, 0, 0], 8], [[10, 0, 0, 0], 8], [[100, 64, 0, 0], 10], [[127, 0, 0, 0], 8], [[169, 254, 0, 0], 16],
  [[172, 16, 0, 0], 12], [[192, 0, 0, 0], 24], [[192, 0, 2, 0], 24], [[192, 88, 99, 0], 24], [[192, 168, 0, 0], 16],
  [[198, 18, 0, 0], 15], [[198, 51, 100, 0], 24], [[203, 0, 113, 0], 24], [[224, 0, 0, 0], 4], [[240, 0, 0, 0], 4],
];

// IPv6 ranges refused outright (IANA IPv6 special-purpose registry, the
// ones not globally reachable, checked 2026-12): discard-only and dummy
// prefixes, the IETF protocol block 2001::/23 (Teredo, benchmarking,
// ORCHID; the few anycast services in it never host a caller's endpoint),
// documentation, local-use NAT64 64:ff9b:1::/48 (its IPv4 sits at a
// different offset and is local by definition), SRv6 SIDs, unique local,
// link-local, site-local and multicast. IPv4-mapped, IPv4-translated,
// IPv4-compatible, well-known NAT64 and 6to4 addresses are checked by the
// IPv4 address they carry.
const BLOCKED_V6: readonly CIDR[] = [
  [[0x01, 0x00, 0, 0, 0, 0, 0, 0], 64], [[0x01, 0x00, 0, 0, 0, 0, 0, 0x01], 64], [[0x20, 0x01, 0x00, 0x00], 23],
  [[0x20, 0x01, 0x0d, 0xb8], 32], [[0x3f, 0xff], 20], [[0x00, 0x64, 0xff, 0x9b, 0x00, 0x01], 48], [[0x5f, 0x00], 16],
  [[0xfc], 7], [[0xfe, 0x80], 10], [[0xfe, 0xc0], 10], [[0xff], 8],
];

function matchesCIDR(bytes: readonly number[], [prefix, bits]: CIDR): boolean {
  for (let bit = 0; bit < bits; bit += 1) {
    const index = Math.floor(bit / 8);
    const mask = 0x80 >> (bit % 8);
    if (((bytes[index] ?? 0) & mask) !== ((prefix[index] ?? 0) & mask)) return false;
  }
  return true;
}

function parseIPv4(text: string): number[] | null {
  const parts = text.split('.');
  if (parts.length !== 4 || parts.some((part) => !/^(0|[1-9][0-9]{0,2})$/u.test(part))) return null;
  const bytes = parts.map(Number);
  return bytes.every((byte) => byte <= 255) ? bytes : null;
}

function parseGroups(text: string): number[] | null {
  if (text === '') return [];
  const groups = text.split(':');
  if (groups.some((group) => !/^[0-9a-f]{1,4}$/iu.test(group))) return null;
  return groups.flatMap((group) => {
    const value = parseInt(group, 16);
    return [value >> 8, value & 0xff];
  });
}

// Sixteen bytes, or null. Accepts "::" compression and a trailing dotted
// IPv4 part; zone IDs are refused.
// Splits a trailing dotted IPv4 part off, standing two zero groups in for
// it; null when that part is not an IPv4 address.
function splitDottedTail(text: string): { rest: string; tail: number[] } | null {
  const dotted = /:(\d+\.\d+\.\d+\.\d+)$/u.exec(text);
  if (dotted === null) return { rest: text, tail: [] };
  const tail = parseIPv4(dotted[1] ?? '');
  return tail === null ? null : { rest: `${text.slice(0, dotted.index)}:0:0`, tail };
}

function parseIPv6(text: string): number[] | null {
  const split = splitDottedTail(text.toLowerCase());
  if (split === null) return null;
  const bytes = expandGroups(split.rest);
  if (bytes !== null && split.tail.length === 4) bytes.splice(12, 4, ...split.tail);
  return bytes;
}

// Sixteen bytes from hex groups with at most one "::".
function expandGroups(text: string): number[] | null {
  const halves = text.split('::');
  if (halves.length > 2) return null;
  const head = parseGroups(halves[0] ?? '');
  const back = halves.length === 2 ? parseGroups(halves[1] ?? '') : [];
  if (head === null || back === null) return null;
  const fill = 16 - head.length - back.length;
  if ((halves.length === 1 && fill !== 0) || fill < 0) return null;
  return [...head, ...new Array<number>(fill).fill(0), ...back];
}

function isPublicIPv4(bytes: readonly number[]): boolean {
  return !BLOCKED_V4.some((range) => matchesCIDR(bytes, range));
}

// The IPv4 address an IPv6 address stands for, if any.
// Prefixes whose last 32 bits are an IPv4 address: IPv4-mapped
// ::ffff:0:0/96, IPv4-translated ::ffff:0:0:0/96, IPv4-compatible ::/96
// and well-known NAT64 64:ff9b::/96.
const IPV4_TAIL_PREFIXES: readonly CIDR[] = [
  [[0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0xff, 0xff], 96], [[0, 0, 0, 0, 0, 0, 0, 0, 0xff, 0xff, 0, 0], 96],
  [[0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0], 96], [[0x00, 0x64, 0xff, 0x9b, 0, 0, 0, 0, 0, 0, 0, 0], 96],
];

function readEmbeddedIPv4(bytes: readonly number[]): number[] | null {
  if (IPV4_TAIL_PREFIXES.some((range) => matchesCIDR(bytes, range))) return bytes.slice(12, 16);
  if (matchesCIDR(bytes, [[0x20, 0x02], 16])) return bytes.slice(2, 6);
  return null;
}

export function isPublicAddress(address: string): boolean {
  const v4 = parseIPv4(address);
  if (v4 !== null) return isPublicIPv4(v4);
  const v6 = parseIPv6(address.replace(/^\[|\]$/gu, ''));
  if (v6 === null) return false;
  if (BLOCKED_V6.some((range) => matchesCIDR(v6, range))) return false;
  const embedded = readEmbeddedIPv4(v6);
  return embedded === null || isPublicIPv4(embedded);
}

// Resolves once and checks every answer; returns the first, which is the
// one address the connection may use.
async function resolveChecked(hostname: string, resolve: RelayResolver): Promise<string> {
  let addresses: readonly string[];
  try {
    addresses = await resolve(hostname);
  } catch (error) {
    throw createAppError('ERR_URL_FETCH_FAILED', error);
  }
  const first = addresses[0];
  if (first === undefined) throw createAppError('ERR_URL_FETCH_FAILED');
  if (!addresses.every(isPublicAddress)) throw createAppError('ERR_URL_REFUSED');
  return first;
}

const REDIRECT_STATUSES = new Set([301, 302, 303, 307, 308]);

async function relayHops(raw: string, init: RelayInit, options: RelayOptions & { readonly signal: AbortSignal }): Promise<Response> {
  const { signal } = options;
  let url = checkCallerURL(raw, options);
  for (let hop = 0; ; hop += 1) {
    const hostname = url.hostname.toLowerCase().replace(/\.$/u, '');
    const address = await resolveChecked(hostname, options.resolve);
    signal.throwIfAborted();
    const request = new Request(url, { method: init.method, headers: init.headers, redirect: 'manual', ...(init.body === undefined ? {} : { body: new Uint8Array(init.body) }) });
    const response = await options.connect({ address, hostname, request, signal });
    const location = response.headers.get('location');
    if (options.redirects === 'refuse' || !REDIRECT_STATUSES.has(response.status) || location === null) return response;
    await response.body?.cancel();
    if (hop >= FETCH_MAX_REDIRECTS || !URL.canParse(location, url)) throw createAppError('ERR_URL_FETCH_FAILED');
    url = checkCallerURL(new URL(location, url).toString(), options);
  }
}

type RelayInit = { readonly method: 'POST' | 'GET'; readonly headers: Readonly<Record<string, string>>; readonly body?: Uint8Array };

// One deadline for the whole exchange, across hops: a slow lookup, a slow
// connect or an answer dripped a byte at a time all end at deadlineMs.
export async function relayFetch(raw: string, init: RelayInit, options: RelayOptions): Promise<Response> {
  const controller = new AbortController();
  const deadline = new Promise<never>((_resolve, reject) => {
    controller.signal.addEventListener('abort', () => {
      reject(createAppError('ERR_URL_FETCH_FAILED'));
    });
  });
  const timer = setTimeout(() => {
    controller.abort();
  }, options.deadlineMs ?? RELAY_DEADLINE_MS);
  try {
    return await Promise.race([relayHops(raw, init, { ...options, signal: controller.signal }), deadline]);
  } finally {
    clearTimeout(timer);
    // Ends any connection still open once the answer (or the error) is in.
    controller.abort();
  }
}
