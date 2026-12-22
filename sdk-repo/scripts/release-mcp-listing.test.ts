// `pnpm release:mcp-listing` against a stubbed machine: git, go,
// mcp-publisher, DNS and every registry read are faked, and nothing reaches
// a network. Breaks when mcp-publisher could log in before the clone, the
// tag, server.json, npm, the domain's TXT records, the pinned publisher
// checksum, the owner's `y` and the key have all been checked; when a stray
// MCP key on the domain or a key that is not the committed one still leads
// to a login; when the key travels in an argument or the token lands in the
// real HOME; when the logout does not run after a failed publish; and when
// `--init` prints a key whose public half is not the one it writes.
import { generateKeyPairSync } from 'node:crypto';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { initKey, PUBLISHER_SUM, publicKeyOfSeed, releaseMCPListing } from './release-mcp-listing.ts';
import type { HTTPAnswer, Question, RunOptions, RunResult } from './release-terminal.ts';

const VERSION = '0.1.0';
const HEAD = 'c'.repeat(40);
const scratch = mkdtempSync(join(tmpdir(), 'mcp-listing-test-'));
afterAll(() => { rmSync(scratch, { recursive: true, force: true }); });

// A key made for this run only.
const seedOf = (): string => Buffer.from((generateKeyPairSync('ed25519').privateKey.export({ format: 'jwk' }) as { d: string }).d, 'base64url').toString('hex');
const SEED = seedOf();
const PUBLIC_KEY = publicKeyOfSeed(SEED);
const RECORD = `v=MCPv1; k=ed25519; p=${PUBLIC_KEY}`;

const ok = (stdout = ''): RunResult => ({ code: 0, stdout, stderr: '' });
const failed = (stderr = 'failed'): RunResult => ({ code: 1, stdout: '', stderr });

type World = {
  readonly commands?: Record<string, RunResult>;
  readonly http?: Record<string, HTTPAnswer>;
  readonly txt?: string[][];
  readonly env?: Record<string, string>;
  readonly answers?: readonly string[];
  readonly server?: Record<string, unknown>;
  readonly publicKey?: string | null;
  readonly fails?: RegExp;
};

const SERVER = {
  name: 'com.paperfulpost/mcp', version: VERSION,
  packages: [{ registryType: 'npm', identifier: 'paperfulpost-mcp', version: VERSION, transport: { type: 'stdio' } }],
};

const GOOD_HTTP: Record<string, HTTPAnswer> = {
  [`https://registry.npmjs.org/paperfulpost-mcp/${VERSION}`]: { status: 200, body: { name: 'paperfulpost-mcp', version: VERSION, mcpName: 'com.paperfulpost/mcp' } },
  [`https://registry.modelcontextprotocol.io/v0/servers/com.paperfulpost%2Fmcp/versions/${VERSION}`]: { status: 200, body: { server: SERVER, _meta: {} } },
};

function stubMachine(world: World) {
  const root = mkdtempSync(join(scratch, 'clone-'));
  mkdirSync(join(root, 'packages/paperful-mcp'), { recursive: true });
  writeFileSync(join(root, 'packages/paperful-mcp/server.json'), JSON.stringify(world.server ?? SERVER));
  if (world.publicKey !== null) writeFileSync(join(root, 'mcp-public-key.txt'), `${world.publicKey ?? PUBLIC_KEY}\n`);
  const events: string[] = [];
  // Each command's added environment, by its line.
  const envs = new Map<string, Record<string, string> | undefined>();
  const answers = [...(world.answers ?? ['y', SEED])];
  const http = { ...GOOD_HTTP, ...world.http };
  const fakes: Record<string, RunResult> = {
    'remote get-url origin': ok('git@github.com:rafael-kennedy/paperfulpost-sdks.git'),
    'tag --points-at HEAD --list v*': ok(`v${VERSION}\n`),
    [`rev-parse refs/tags/v${VERSION}^{commit}`]: ok(HEAD),
    [`ls-remote --tags origin refs/tags/v${VERSION}`]: ok(`${HEAD}\trefs/tags/v${VERSION}\n`),
    'go mod download': ok(JSON.stringify({ Path: 'github.com/modelcontextprotocol/registry', Version: 'v1.8.41', Sum: PUBLISHER_SUM })),
  };

  const run = async (command: string, args: readonly string[], options: RunOptions = {}): Promise<RunResult> => {
    const shown = command === 'git' && args[0] === '-C' ? args.slice(2) : args;
    const name = command.endsWith('/bin/publisher') ? 'publisher' : command;
    const line = [name, ...shown].join(' ').replaceAll(root, '<root>');
    events.push(`run ${line}`);
    envs.set(line, options.env === undefined ? undefined : { ...options.env });
    if (world.fails?.test(line) === true) return failed();
    const key = line.replace(/^git /u, '');
    const stubbed = Object.entries({ ...fakes, ...world.commands }).find(([prefix]) => key === prefix || key.startsWith(`${prefix} `));
    return stubbed?.[1] ?? ok();
  };
  const deps = {
    run,
    ask: async (question: Question) => {
      events.push(`ask${question.hidden ? ' hidden' : ''} ${question.text}`);
      return answers.shift() ?? '';
    },
    print: (line: string) => { events.push(`print ${line}`); },
    readHTTP: async (url: string) => {
      events.push(`read ${url}`);
      return http[url] ?? { status: 599, body: null };
    },
    resolveTXT: async (domain: string) => {
      events.push(`dns ${domain}`);
      return world.txt ?? [['google-site-verification=synthetic'], [RECORD]];
    },
    env: { HOME: join(scratch, 'owner-home'), ...world.env },
    root,
  };
  return { deps, events, envs, root };
}

const publisherSteps = (events: readonly string[]): string[] => events.filter((event) => event.startsWith('run publisher'));

describe('release:mcp-listing, all checks passing', () => {
  it('checks, builds the pinned publisher, asks, then logs in with the key in the environment, publishes and logs out', async () => {
    const { deps, events, envs } = stubMachine({});
    await releaseMCPListing(deps, []);
    const steps = events.filter((event) => /^(ask|run (go|publisher)|dns)/u.test(event)).map((event) => event.replace(/^run go (mod download|install|clean).*$/u, 'run go $1'));
    expect(steps).toEqual([
      'run go version',
      'dns paperfulpost.com',
      'run go mod download',
      'run go install',
      'ask List com.paperfulpost/mcp 0.1.0 in the MCP registry with this server.json? [y/N] ',
      'ask hidden MCP registry key (hidden): ',
      'run publisher login dns --domain paperfulpost.com',
      'run publisher publish <root>/packages/paperful-mcp/server.json',
      'run publisher logout',
      'run go clean',
    ]);
    // The key is in the login's environment only, never in an argument.
    expect(events.filter((event) => event.includes(SEED))).toEqual([]);
    const loginEnv = envs.get('publisher login dns --domain paperfulpost.com');
    expect(loginEnv?.['MCP_PRIVATE_KEY']).toBe(SEED);
    expect([...envs.values()].filter((env) => env?.['MCP_PRIVATE_KEY'] !== undefined)).toHaveLength(1);
    // The token's HOME is a throwaway folder, gone afterwards.
    const home = loginEnv?.['HOME'] ?? '';
    expect(home.startsWith(join(tmpdir(), 'mcp-listing-'))).toBe(true);
    expect(existsSync(home)).toBe(false);
    for (const step of publisherSteps(events)) expect(envs.get(step.slice('run '.length))?.['HOME'], step).toBe(home);
    expect(events.at(-1)).toBe('print Listed com.paperfulpost/mcp 0.1.0.');
  });
});

describe('release:mcp-listing stops before mcp-publisher runs', () => {
  const STOPS: [string, World, RegExp][] = [
    ['in an agent session', { env: { CLAUDECODE: '1' } }, /only on the owner's own machine/u],
    ['without go', { commands: { 'go version': { code: 127, stdout: '', stderr: 'ENOENT' } } }, /needs go/u],
    ['in another repository', { commands: { 'remote get-url origin': ok('https://github.com/rafael-kennedy/paperfulpost.git') } }, /origin here is/u],
    ['with a changed tracked file', { commands: { 'status --porcelain --untracked-files=no': ok(' M packages/paperful-mcp/server.json') } }, /Tracked files differ/u],
    ['off a tag', { commands: { 'tag --points-at HEAD --list v*': ok('') } }, /exactly one v\* tag/u],
    ['when origin\'s tag is another commit', { commands: { [`ls-remote --tags origin refs/tags/v${VERSION}`]: ok(`${'d'.repeat(40)}\trefs/tags/v${VERSION}`) } }, /not the commit checked out/u],
    ['when the tag is not on main', { commands: { 'merge-base --is-ancestor HEAD origin/main': failed('') } }, /not on origin\/main/u],
    ['when server.json names another version', { server: { ...SERVER, version: '0.0.9' } }, /must list com\.paperfulpost\/mcp 0\.1\.0/u],
    ['when npm lacks the package', { http: { [`https://registry.npmjs.org/paperfulpost-mcp/${VERSION}`]: { status: 404, body: null } } }, /npm has no paperfulpost-mcp@0\.1\.0/u],
    ['without a committed public key', { publicKey: null }, /mcp-public-key\.txt is missing/u],
    ['with a stray key on the domain', { txt: [[RECORD], [`v=MCPv1; k=ed25519; p=${publicKeyOfSeed(seedOf())}`]] }, /exactly one MCP key/u],
    ['with a second key in the same record', { txt: [[`${RECORD} v=MCPv1; k=ecdsap384; p=AAAA`]] }, /exactly one MCP key/u],
    ['with another key on the domain', { txt: [[`v=MCPv1; k=ed25519; p=${publicKeyOfSeed(seedOf())}`]] }, /exactly one MCP key/u],
    ['with no key on the domain', { txt: [] }, /exactly one MCP key/u],
    ['when the publisher source has another checksum', { commands: { 'go mod download': ok(JSON.stringify({ Sum: 'h1:other=' })) } }, /not the pinned/u],
    ['when the publisher does not build', { commands: { 'go install': failed('build error') } }, /Building mcp-publisher failed/u],
    ['at a "no"', { answers: ['n'] }, /Stopped at your answer/u],
    ['with a key that is not the committed one', { answers: ['y', seedOf()] }, /not the one in mcp-public-key\.txt/u],
    ['with a key that is not hex', { answers: ['y', 'not a key'] }, /not 64 hexadecimal digits/u],
  ];

  it.each(STOPS)('%s', async (_name, world, message) => {
    const { deps, events } = stubMachine(world);
    await expect(releaseMCPListing(deps, [])).rejects.toThrow(message);
    expect(publisherSteps(events)).toEqual([]);
  });

  it('checks the domain before building or asking anything', async () => {
    const { deps, events } = stubMachine({ txt: [] });
    await expect(releaseMCPListing(deps, [])).rejects.toThrow(/exactly one MCP key/u);
    expect(events.filter((event) => /^(ask|run go (mod|install))/u.test(event))).toEqual([]);
  });
});

describe('release:mcp-listing after the login', () => {
  it('logs out when the publish fails', async () => {
    const { deps, events } = stubMachine({ fails: /^publisher publish/u });
    await expect(releaseMCPListing(deps, [])).rejects.toThrow(/publish failed/u);
    expect(publisherSteps(events).map((event) => event.split(' ')[2])).toEqual(['login', 'publish', 'logout']);
  });

  it('logs out when the login fails, and publishes nothing', async () => {
    const { deps, events } = stubMachine({ fails: /^publisher login/u });
    await expect(releaseMCPListing(deps, [])).rejects.toThrow(/login dns failed/u);
    expect(publisherSteps(events).map((event) => event.split(' ')[2])).toEqual(['login', 'logout']);
  });

  it('says so when the registry does not show the listing', async () => {
    const http = { [`https://registry.modelcontextprotocol.io/v0/servers/com.paperfulpost%2Fmcp/versions/${VERSION}`]: { status: 404, body: null } };
    const { deps } = stubMachine({ http });
    await expect(releaseMCPListing(deps, [])).rejects.toThrow(/does not show/u);
  });
});

describe('release:mcp-listing --init', () => {
  it('writes the public half of the private key it prints, and the matching TXT record', async () => {
    const { deps, events, root } = stubMachine({ publicKey: null });
    await releaseMCPListing(deps, ['--init']);
    const printed = events.join('\n');
    const seed = /^ {2}([0-9a-f]{64})$/mu.exec(printed)?.[1] ?? '';
    const written = readFileSync(join(root, 'mcp-public-key.txt'), 'utf8').trim();
    expect(publicKeyOfSeed(seed)).toBe(written);
    expect(printed).toContain(`  v=MCPv1; k=ed25519; p=${written}\n`);
    // Nothing ran: no command, request or lookup.
    expect(events.filter((event) => /^(run|read|dns|ask)/u.test(event))).toEqual([]);
  });

  it('refuses to replace a committed key', async () => {
    const { deps, root } = stubMachine({});
    expect(() => { initKey(deps); }).toThrow(/exists/u);
    expect(readFileSync(join(root, 'mcp-public-key.txt'), 'utf8').trim()).toBe(PUBLIC_KEY);
  });

  it('refuses in an agent session, so no agent sees the key', async () => {
    const { deps, root } = stubMachine({ publicKey: null, env: { CLAUDECODE: '1' } });
    await expect(releaseMCPListing(deps, ['--init'])).rejects.toThrow(/only on the owner's own machine/u);
    expect(existsSync(join(root, 'mcp-public-key.txt'))).toBe(false);
  });
});
