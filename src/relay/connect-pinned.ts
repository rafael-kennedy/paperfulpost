// The static IP relay's Node connector (plan 0002, unit 4, R2-14), the
// RelayConnector that relay-guard.ts leaves to its host. It opens TLS to
// the one address the guard checked, never resolving the name again (the
// lookup it gives Node refuses to run), and sends the endpoint's host name
// as the TLS server name (SNI, also what the certificate is checked
// against) and as the Host header. The answer is read up to 256 KB and the
// rest is dropped. relayFetch's signal is the deadline for the whole
// exchange (10 seconds, connect through last byte, across hops): when it
// aborts, the connection is destroyed wherever it is, so an endpoint that
// drips a byte at a time cannot hold the attempt open.
import { request as httpsRequest } from 'node:https';
import type { IncomingMessage } from 'node:http';
import type { LookupFunction } from 'node:net';
import { createAppError } from '@/errors/app-error';
import type { RelayConnector } from '@/relay/relay-guard';

export const RELAY_MAX_RESPONSE_BYTES = 256 * 1024;

export type PinnedOptions = {
  // 443 in production; tests point it at a local TLS server.
  readonly port?: number;
  // Extra trusted roots, for a test server's own certificate only.
  readonly ca?: string;
};

// The connection must use the address it was given; a lookup is a bug.
const refuseLookup: LookupFunction = (_hostname, _options, callback) => {
  callback(createAppError('ERR_URL_REFUSED'), '', 4);
};

function joinParts(parts: readonly Uint8Array[]): Uint8Array {
  const joined = new Uint8Array(parts.reduce((sum, part) => sum + part.length, 0));
  let offset = 0;
  for (const part of parts) {
    joined.set(part, offset);
    offset += part.length;
  }
  return joined;
}

function readCapped(response: IncomingMessage): Promise<Uint8Array> {
  return new Promise((resolve, reject) => {
    const parts: Uint8Array[] = [];
    let total = 0;
    response.on('data', (part: Uint8Array) => {
      total += part.length;
      if (total > RELAY_MAX_RESPONSE_BYTES) {
        response.destroy();
        resolve(joinParts(parts));
        return;
      }
      parts.push(part);
    });
    response.on('end', () => {
      resolve(joinParts(parts));
    });
    response.on('error', reject);
  });
}

function toHeaders(response: IncomingMessage): Headers {
  const headers = new Headers();
  for (const [name, value] of Object.entries(response.headers)) {
    if (typeof value === 'string') headers.set(name, value);
    if (Array.isArray(value)) for (const one of value) headers.append(name, one);
  }
  return headers;
}

export function createPinnedConnector(options: PinnedOptions = {}): RelayConnector {
  return async ({ address, hostname, request, signal }) => {
    signal.throwIfAborted();
    const url = new URL(request.url);
    const body = new Uint8Array(await request.arrayBuffer());
    const headers: Record<string, string> = { ...Object.fromEntries(request.headers), host: hostname, 'content-length': String(body.length) };
    return new Promise<Response>((resolve, reject) => {
      const outgoing = httpsRequest({
        host: address, port: options.port ?? 443, servername: hostname, path: `${url.pathname}${url.search}`, method: request.method,
        headers, lookup: refuseLookup, ...(options.ca === undefined ? {} : { ca: options.ca }),
      }, (response) => {
        signal.addEventListener('abort', () => {
          response.destroy();
        }, { once: true });
        readCapped(response).then((bytes) => {
          if (signal.aborted) {
            reject(createAppError('ERR_URL_FETCH_FAILED'));
            return;
          }
          resolve(new Response(bytes.length === 0 ? null : new Uint8Array(bytes), { status: response.statusCode ?? 502, headers: toHeaders(response) }));
        }, reject);
      });
      signal.addEventListener('abort', () => {
        outgoing.destroy(createAppError('ERR_URL_FETCH_FAILED'));
        reject(createAppError('ERR_URL_FETCH_FAILED'));
      }, { once: true });
      outgoing.on('error', (error) => {
        reject(createAppError('ERR_URL_FETCH_FAILED', error));
      });
      outgoing.end(body);
    });
  };
}
