// The MCP server's file_path boundary over a fake API (the network
// boundary) and a real MCP client. A model picks the path and text it has
// read can steer it, so the server must read only a regular PDF of at most
// 100 MB inside its files directory. Breaks when a path, a symlink or a
// special file outside that rule reaches the API (verify-33, V33-2), when
// file_path reads anything with PAPERFUL_MCP_FILES_DIR unset or set to a
// filesystem root or the home directory (verify-34, V34-1), or the
// binary's read of the variable gains a default (verify-35, V35-4), or when a
// missing file is retried as a connection failure.
import { execFileSync } from 'node:child_process';
import { mkdir, mkdtemp, symlink, truncate, writeFile } from 'node:fs/promises';
import { homedir, tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { describe, expect, it } from 'vitest';
import { createPaperful } from 'paperful';
import { createMCPServer, readFilesDirectory } from './create-mcp-server.ts';

const SECRET = 'SECRET_VALUE=not-for-upload';

type Arranged = {
  root: string; outside: string; bodies: string[];
  call: (filePath: string) => Promise<{ isError: boolean; text: string }>;
  callWithFile: (file: string) => Promise<{ isError: boolean; text: string }>;
};

// The files directory the server gets, from the arranged folders; the
// allowed folder by default.
type PickDirectory = (folders: { readonly root: string; readonly base: string }) => string | undefined;

async function arrange(pickDirectory: PickDirectory = ({ root }) => root): Promise<Arranged> {
  const base = await mkdtemp(join(tmpdir(), 'paperful-mcp-'));
  const root = join(base, 'allowed');
  const outside = join(base, 'outside');
  await mkdir(root);
  await mkdir(outside);
  await writeFile(join(root, 'agreement.pdf'), '%PDF-1.4 synthetic test document');
  await writeFile(join(root, 'dot-env'), SECRET);
  await writeFile(join(outside, 'elsewhere.pdf'), `%PDF-1.4 ${SECRET}`);
  await symlink(join(outside, 'elsewhere.pdf'), join(root, 'looks-like.pdf'));
  await symlink(join(root, 'agreement.pdf'), join(root, 'alias.pdf'));
  await mkdir(join(root, 'folder.pdf'));
  execFileSync('mkfifo', [join(root, 'pipe.pdf')]);
  await writeFile(join(root, 'huge.pdf'), '%PDF-1.4 ');
  await truncate(join(root, 'huge.pdf'), 100 * 1024 * 1024 + 1);

  const bodies: string[] = [];
  const client = createPaperful('pfp_test_example', {
    baseURL: 'https://api.example.test', sleep: async () => undefined,
    fetch: async (input, init) => {
      bodies.push(await new Request(input, init).text());
      return Response.json({ id: 'sr_1', object: 'signature_request', status: 'awaiting_signer' }, { status: 201 });
    },
  });
  const [clientSide, serverSide] = InMemoryTransport.createLinkedPair();
  await createMCPServer(client, { filesDirectory: pickDirectory({ root, base }) }).connect(serverSide);
  const mcp = new Client({ name: 'test-agent', version: '0.0.0' });
  await mcp.connect(clientSide);
  const callWith = async (document: Record<string, string>): Promise<{ isError: boolean; text: string }> => {
    const result = await mcp.callTool({ name: 'create_signature_request', arguments: { ...document, signer: { name: 'Example Signer' } } });
    const content = result.content as { text: string }[];
    return { isError: result.isError === true, text: content[0]?.text ?? '' };
  };
  return { root, outside, bodies, call: async (filePath) => callWith({ file_path: filePath }), callWithFile: async (file) => callWith({ file }) };
}

describe('MCP file_path', () => {
  it('streams a PDF inside the files directory, by relative or absolute path or a link inside it', async () => {
    const { root, bodies, call } = await arrange();
    for (const filePath of ['agreement.pdf', join(root, 'agreement.pdf'), 'alias.pdf']) {
      const result = await call(filePath);
      expect([filePath, result.isError]).toEqual([filePath, false]);
    }
    expect(bodies).toHaveLength(3);
    expect(bodies.every((body) => body.includes('%PDF-1.4 synthetic test document'))).toBe(true);
  });

  it('refuses paths outside the directory, links out of it, special files, non-PDFs and files over 100 MB, before any request', async () => {
    const { outside, bodies, call } = await arrange();
    const refused = [
      [join(outside, 'elsewhere.pdf'), 'outside'],
      ['../outside/elsewhere.pdf', 'outside'],
      ['looks-like.pdf', 'outside'],
      ['/dev/zero', 'outside'],
      ['/etc/hostname', 'outside'],
      ['pipe.pdf', 'not a regular file'],
      ['folder.pdf', 'not a regular file'],
      ['dot-env', 'not a PDF'],
      ['huge.pdf', 'larger than 100 MB'],
      ['missing.pdf', 'No file at missing.pdf'],
    ] as const;
    for (const [filePath, reason] of refused) {
      const result = await call(filePath);
      expect([filePath, result.isError, result.text]).toEqual([filePath, true, expect.stringContaining(reason)]);
    }
    expect(bodies).toEqual([]);
  });

  it('refuses every file_path with no files directory, or one that is a filesystem root, the home directory or holds it, and still sends file', async () => {
    const home = homedir();
    const directories: [string, PickDirectory][] = [
      // As the binary reads the environment (verify-35, V35-4).
      ['unset', () => readFilesDirectory({})],
      ['empty', () => readFilesDirectory({ PAPERFUL_MCP_FILES_DIR: '' })],
      ['filesystem root', () => '/'],
      ['home', () => home],
      ['parent of home', () => dirname(home)],
      ['link to home', ({ base }) => join(base, 'home-link')],
    ];
    for (const [label, pickDirectory] of directories) {
      const { root, outside, bodies, call, callWithFile } = await arrange(pickDirectory);
      await symlink(home, join(dirname(root), 'home-link'));
      for (const filePath of [join(root, 'agreement.pdf'), join(outside, 'elsewhere.pdf'), 'agreement.pdf']) {
        const result = await call(filePath);
        expect([label, filePath, result.isError, result.text]).toEqual([label, filePath, true, expect.stringMatching(/^file_path is off: PAPERFUL_MCP_FILES_DIR /u)]);
      }
      expect([label, bodies]).toEqual([label, []]);
      expect([label, (await callWithFile('file_abc123')).isError]).toEqual([label, false]);
      expect([label, bodies.length]).toEqual([label, 1]);
    }
  });
});

// Plan 0003: signer coordinates reach the API as given, and the tool's own
// schema holds the same bounds. Breaks when the MCP schema lags the API's.
describe('MCP signer coordinates', () => {
  it('passes coordinates through on create_quote, and refuses an out-of-range latitude before any request', async () => {
    const bodies: string[] = [];
    const client = createPaperful('pfp_test_example', {
      baseURL: 'https://api.example.test', sleep: async () => undefined,
      fetch: async (input, init) => {
        bodies.push(await new Request(input, init).text());
        return Response.json({ id: 'qt_1', object: 'quote' }, { status: 200 });
      },
    });
    const [clientSide, serverSide] = InMemoryTransport.createLinkedPair();
    await createMCPServer(client, { filesDirectory: undefined }).connect(serverSide);
    const mcp = new Client({ name: 'test-agent', version: '0.0.0' });
    await mcp.connect(clientSide);
    const quote = async (coordinates: Record<string, number>) => mcp.callTool({ name: 'create_quote', arguments: { page_count: 2, signer: { name: 'Example Signer', coordinates } } });

    const accepted = await quote({ latitude: -48.8767, longitude: -123.3933 });
    expect(accepted.isError === true).toBe(false);
    expect(bodies).toHaveLength(1);
    expect(JSON.parse(bodies[0] ?? '{}')).toMatchObject({ signer: { coordinates: { latitude: -48.8767, longitude: -123.3933 } } });
    const refused = await quote({ latitude: 90.01, longitude: -123.3933 });
    expect(refused.isError).toBe(true);
    expect(bodies).toHaveLength(1);
  });
});
