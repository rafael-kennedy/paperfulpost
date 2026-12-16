// The relay's connector (unit 4, R2-14): it connects to the address the
// guard checked, never resolving the name again, sends the endpoint's
// host name as SNI and Host, checks the certificate against that name, and
// reads at most 256 KB of the answer. A local TLS server with a throwaway
// self-signed certificate stands in for the endpoint.
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { createServer, type Server } from 'node:https';
import type { AddressInfo } from 'node:net';
import { TLSSocket } from 'node:tls';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createPinnedConnector, RELAY_MAX_RESPONSE_BYTES } from '@/relay/connect-pinned';

const HOST = 'hooks.caller-fixture.net';

type Seen = { servername: string | false | null; host: string | undefined; path: string | undefined; body: string };

let server: Server;
let port = 0;
let certificate = '';
const seen: Seen[] = [];

beforeAll(async () => {
  const folder = mkdtempSync(path.join(tmpdir(), 'pfp-relay-'));
  const keyPath = path.join(folder, 'key.pem');
  const certPath = path.join(folder, 'cert.pem');
  execFileSync('openssl', ['req', '-x509', '-newkey', 'ec', '-pkeyopt', 'ec_paramgen_curve:prime256v1', '-nodes', '-days', '1',
    '-subj', `/CN=${HOST}`, '-addext', `subjectAltName=DNS:${HOST}`, '-keyout', keyPath, '-out', certPath], { stdio: 'ignore' });
  certificate = readFileSync(certPath, 'utf8');
  const key = readFileSync(keyPath, 'utf8');
  rmSync(folder, { recursive: true });
  server = createServer({ key, cert: certificate }, (incoming, outgoing) => {
    const parts: Uint8Array[] = [];
    incoming.on('data', (part: Uint8Array) => parts.push(part));
    incoming.on('end', () => {
      const servername = incoming.socket instanceof TLSSocket ? incoming.socket.servername : null;
      seen.push({ servername, host: incoming.headers.host, path: incoming.url, body: parts.map((part) => new TextDecoder().decode(part)).join('') });
      if (incoming.url === '/drip') {
        // A byte every 50 ms, never ending: no idle timeout would fire.
        outgoing.writeHead(200);
        const timer = setInterval(() => outgoing.write('x'), 50);
        outgoing.on('close', () => {
          clearInterval(timer);
        });
        return;
      }
      if (incoming.url === '/huge') {
        outgoing.writeHead(200);
        outgoing.end(new Uint8Array(RELAY_MAX_RESPONSE_BYTES * 2).fill(120));
        return;
      }
      outgoing.writeHead(204);
      outgoing.end();
    });
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  port = (server.address() as AddressInfo).port;
});

afterAll(async () => {
  await new Promise((resolve) => server.close(resolve));
});

const open = (): AbortSignal => new AbortController().signal;

function post(url: string): Request {
  return new Request(url, { method: 'POST', headers: { 'webhook-id': 'evt_fixture' }, body: '{"type":"fixture"}' });
}

describe('pinned connector', () => {
  it('connects to the given address with the host name as SNI and Host', async () => {
    const connect = createPinnedConnector({ port, ca: certificate });
    const response = await connect({ address: '127.0.0.1', hostname: HOST, request: post(`https://${HOST}/hooks?x=1`), signal: open() });
    expect(response.status).toBe(204);
    expect(seen.at(-1)).toEqual({ servername: HOST, host: HOST, path: '/hooks?x=1', body: '{"type":"fixture"}' });
  });

  it('refuses a certificate that does not name the host', async () => {
    const connect = createPinnedConnector({ port, ca: certificate });
    await expect(connect({ address: '127.0.0.1', hostname: 'other.caller-fixture.net', request: post('https://other.caller-fixture.net/x'), signal: open() })).rejects.toThrow();
  });

  it('reads at most 256 KB of the answer', async () => {
    const connect = createPinnedConnector({ port, ca: certificate });
    const response = await connect({ address: '127.0.0.1', hostname: HOST, request: post(`https://${HOST}/huge`), signal: open() });
    expect(response.status).toBe(200);
    expect((await response.arrayBuffer()).byteLength).toBeLessThanOrEqual(RELAY_MAX_RESPONSE_BYTES);
  });

  it('drops an answer dripped a byte at a time when the deadline aborts', async () => {
    const connect = createPinnedConnector({ port, ca: certificate });
    const started = Date.now();
    await expect(connect({ address: '127.0.0.1', hostname: HOST, request: post(`https://${HOST}/drip`), signal: AbortSignal.timeout(300) })).rejects.toThrow();
    expect(Date.now() - started).toBeLessThan(2000);
  });
});
