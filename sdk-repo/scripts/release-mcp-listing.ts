// `pnpm release:mcp-listing`: lists the released MCP server in the official
// MCP registry as `com.paperfulpost/mcp`, from the owner's clone of this
// repository at the released tag, so the code that holds the signing key is
// code the owner merged. No workflow publishes to the MCP registry.
//
// The namespace is proven by a DNS TXT record on paperfulpost.com that names
// an Ed25519 public key; the private key lives only in the owner's password
// manager and is typed at a hidden prompt. Order, nothing written before the
// end:
//   1. owner's machine, tools, a clean clone at a `v*` tag that origin has
//      at the same commit, on `origin/main`
//   2. server.json names this version and the npm package, which npm already
//      has with the same mcpName
//   3. the domain's TXT records hold exactly one MCP key, the one committed
//      in mcp-public-key.txt (a second key would let someone else list)
//   4. mcp-publisher built from its pinned source, checked against the Go
//      checksum pinned here
//   5. the owner's `y`, then the key, which must match the committed one
//   6. login, publish and logout in a throwaway HOME, so the registry token
//      never lands in the owner's home; then the listing is read back
//
// `--init` (R3 in README.md, once, before the first sync, run in the private
// repository): makes the key pair, prints the private key and the TXT
// record, and writes the public key to mcp-public-key.txt for committing.
import { createPrivateKey, createPublicKey, generateKeyPairSync } from 'node:crypto';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  checkPublicClone, checkTools, checkTrackedClean, confirm, git, readArray, readPath, refuseOutsideOwnerMachine, stop,
  type Asker, type HTTPReader, type Runner,
} from './release-terminal.ts';

const SCRIPT = 'pnpm release:mcp-listing';
const MCP_NAME = 'com.paperfulpost/mcp';
const MCP_DOMAIN = 'paperfulpost.com';
const MCP_PACKAGE = 'paperfulpost-mcp';
const SERVER_JSON = 'packages/paperful-mcp/server.json';
// Next to scripts/: the repository root here, sdk-repo/ in the private one.
const PUBLIC_KEY_FILE = 'mcp-public-key.txt';
const MCP_REGISTRY = 'https://registry.modelcontextprotocol.io';
const NPM_REGISTRY = 'https://registry.npmjs.org/';

// mcp-publisher, pinned. Built from the module source that the Go checksum
// database records for this version; the h1 sum (a SHA-256 over the module's
// files) must match before anything is built. To move the pin, take the
// version and its h1 line from https://sum.golang.org/lookup/<module>@<version>.
const PUBLISHER_MODULE = 'github.com/modelcontextprotocol/registry';
const PUBLISHER_VERSION = 'v1.8.41';
export const PUBLISHER_SUM = 'h1:Zq200KvA8m/hpDxY5hXqgQPZj0bJiGbj5Ad9b1SWqWg=';

type DNSReader = (domain: string) => Promise<string[][]>;

export type MCPListingDeps = {
  readonly run: Runner;
  readonly ask: Asker;
  readonly print: (line: string) => void;
  readonly readHTTP: HTTPReader;
  readonly resolveTXT: DNSReader;
  readonly env: Readonly<Record<string, string | undefined>>;
  // The root of the clone (the folder holding scripts/).
  readonly root: string;
};

const TXT_RECORD = (publicKey: string): string => `v=MCPv1; k=ed25519; p=${publicKey}`;

// PKCS#8 wrapping of a raw Ed25519 seed (RFC 8410).
const PKCS8_ED25519_PREFIX = Buffer.from('302e020100300506032b657004220420', 'hex');

// The base64 public key of a 64-hex-digit seed, as the TXT record names it.
export function publicKeyOfSeed(seedHex: string): string {
  if (!/^[0-9a-f]{64}$/iu.test(seedHex)) stop('The key is not 64 hexadecimal digits. Nothing was published.');
  const key = createPrivateKey({ key: Buffer.concat([PKCS8_ED25519_PREFIX, Buffer.from(seedHex, 'hex')]), format: 'der', type: 'pkcs8' });
  const x = readPath(createPublicKey(key).export({ format: 'jwk' }), ['x']);
  return Buffer.from(String(x), 'base64url').toString('base64');
}

export function initKey(deps: Pick<MCPListingDeps, 'print' | 'env' | 'root'>): void {
  refuseOutsideOwnerMachine(`${SCRIPT} --init`, deps.env);
  const file = join(deps.root, PUBLIC_KEY_FILE);
  if (existsSync(file)) stop(`${file} exists. To rotate the key, follow "Rotating the MCP key" in README.md.`);
  const { privateKey } = generateKeyPairSync('ed25519');
  const seed = Buffer.from(String(readPath(privateKey.export({ format: 'jwk' }), ['d'])), 'base64url').toString('hex');
  const publicKey = publicKeyOfSeed(seed);
  writeFileSync(file, `${publicKey}\n`);
  deps.print([
    'MCP registry signing key. Save the private key in your password manager now, as "paperfulpost MCP registry key".',
    'It is printed once and stored nowhere else:',
    '',
    `  ${seed}`,
    '',
    `Cloudflare > ${MCP_DOMAIN} > DNS > Add record: type TXT, name @, content:`,
    '',
    `  ${TXT_RECORD(publicKey)}`,
    '',
    `The public key is in ${file}. Commit it, merge, then run pnpm sdks:sync.`,
    'Clear this terminal\'s scrollback when the key is saved.',
  ].join('\n'));
}

async function checkReleasedTag(run: Runner, root: string): Promise<string> {
  await checkPublicClone(run, root);
  await checkTrackedClean(run, root);
  const tags = (await git(run, root, ['tag', '--points-at', 'HEAD', '--list', 'v*'])).split('\n').filter((tag) => tag !== '');
  if (tags.length !== 1) stop(`HEAD must carry exactly one v* tag; it has ${tags.join(', ') || 'none'}. Check out the released tag.`);
  const [tag = ''] = tags;
  const local = await git(run, root, ['rev-parse', `refs/tags/${tag}^{commit}`]);
  // An annotated tag is listed twice: the tag object, then `^{}` with its
  // commit. A tag made in the GitHub UI is lightweight: one line.
  const remote = new Map((await git(run, root, ['ls-remote', '--tags', 'origin', `refs/tags/${tag}`])).split('\n').map((line) => {
    const [object = '', ref = ''] = line.split('\t');
    return [ref, object] as const;
  }));
  const remoteCommit = remote.get(`refs/tags/${tag}^{}`) ?? remote.get(`refs/tags/${tag}`);
  if (remoteCommit !== local) stop(`origin's ${tag} is not the commit checked out here.`);
  const onMain = await run('git', ['-C', root, 'merge-base', '--is-ancestor', 'HEAD', 'origin/main']);
  if (onMain.code !== 0) stop(`${tag} is not on origin/main.`);
  return tag.slice(1);
}

async function checkServerJSON(deps: MCPListingDeps, version: string): Promise<string> {
  const path = join(deps.root, SERVER_JSON);
  const server: unknown = JSON.parse(readFileSync(path, 'utf8'));
  const packages = readArray(server, ['packages']);
  const [npmPackage] = packages;
  const matches = readPath(server, ['name']) === MCP_NAME && readPath(server, ['version']) === version && packages.length === 1
    && readPath(npmPackage, ['registryType']) === 'npm' && readPath(npmPackage, ['identifier']) === MCP_PACKAGE && readPath(npmPackage, ['version']) === version;
  if (!matches) stop(`${SERVER_JSON} must list ${MCP_NAME} ${version} with the one npm package ${MCP_PACKAGE}@${version}.`);
  const published = await deps.readHTTP(`${NPM_REGISTRY}${MCP_PACKAGE}/${version}`);
  if (published.status !== 200 || readPath(published.body, ['mcpName']) !== MCP_NAME) {
    stop(`npm has no ${MCP_PACKAGE}@${version} with mcpName ${MCP_NAME} (answered ${published.status}). Publish the release first (R6).`);
  }
  return path;
}

function readExpectedKey(root: string): string {
  const file = join(root, PUBLIC_KEY_FILE);
  if (!existsSync(file)) stop(`${PUBLIC_KEY_FILE} is missing. Make the key first (R3 in README.md).`);
  const key = readFileSync(file, 'utf8').trim();
  if (Buffer.from(key, 'base64').length !== 32 || Buffer.from(key, 'base64').toString('base64') !== key) stop(`${PUBLIC_KEY_FILE} does not hold a base64 Ed25519 public key.`);
  return key;
}

const MCP_PROOF = /v=MCPv1;\s*k=([^;]+);\s*p=([A-Za-z0-9+/=]+)/gu;

// Every TXT string on the domain that mentions MCPv1 must be our one record.
// The registry accepts any well-formed one, so a stray key is a stranger who
// can rewrite the listing.
async function checkDNS(resolveTXT: DNSReader, expected: string): Promise<void> {
  const records = (await resolveTXT(MCP_DOMAIN)).map((chunks) => chunks.join(''));
  const mentions = records.filter((record) => record.includes('MCPv1'));
  const proofs = mentions.flatMap((record) => [...record.matchAll(MCP_PROOF)].map((match) => `${match[1] ?? ''}:${match[2] ?? ''}`));
  if (mentions.length !== 1 || JSON.stringify(proofs) !== JSON.stringify([`ed25519:${expected}`])) {
    stop([
      `The TXT records of ${MCP_DOMAIN} must hold exactly one MCP key, ${TXT_RECORD(expected)}. Found:`,
      ...(mentions.length > 0 ? mentions : ['  (none)']),
      'Nothing was published. An unknown key means someone else can list under this name: see "If a release you did not approve appears" in README.md.',
    ].join('\n'));
  }
}

// Go settings that make the build use the checksum database and nothing
// from the owner's own Go configuration.
const goEnv = (work: string): Record<string, string> => ({
  GOENV: 'off', GOFLAGS: '-mod=readonly', GOPROXY: 'https://proxy.golang.org', GOSUMDB: 'sum.golang.org',
  GONOSUMDB: '', GONOPROXY: '', GOPRIVATE: '', GOINSECURE: '', GOTOOLCHAIN: 'auto',
  GOMODCACHE: join(work, 'gomod'), GOBIN: join(work, 'bin'), GOPATH: join(work, 'gopath'), GOCACHE: join(work, 'gocache'),
});

async function buildPublisher(run: Runner, work: string): Promise<string> {
  const env = goEnv(work);
  const module = `${PUBLISHER_MODULE}@${PUBLISHER_VERSION}`;
  const downloaded = await run('go', ['mod', 'download', '-json', module], { cwd: work, env });
  if (downloaded.code !== 0) stop(`go mod download ${module} failed: ${downloaded.stderr.trim()}`);
  const sum = readPath(JSON.parse(downloaded.stdout), ['Sum']);
  if (sum !== PUBLISHER_SUM) stop(`mcp-publisher source ${module} has checksum ${String(sum)}, not the pinned ${PUBLISHER_SUM}. Nothing was published.`);
  const built = await run('go', ['install', '-trimpath', `${PUBLISHER_MODULE}/cmd/publisher@${PUBLISHER_VERSION}`], { cwd: work, env });
  if (built.code !== 0) stop(`Building mcp-publisher failed: ${built.stderr.trim()}`);
  return join(work, 'bin', 'publisher');
}

// Reads the listing back from the registry and shows it.
async function showListing(deps: MCPListingDeps, version: string): Promise<void> {
  const answer = await deps.readHTTP(`${MCP_REGISTRY}/v0/servers/${encodeURIComponent(MCP_NAME)}/versions/${version}`);
  deps.print(`The registry's listing (${answer.status}):\n${JSON.stringify(answer.body, null, 2)}`);
  const listed = readPath(answer.body, ['server']);
  if (answer.status !== 200 || readPath(listed, ['version']) !== version || readPath(listed, ['packages', 0, 'identifier']) !== MCP_PACKAGE) {
    stop(`The registry does not show ${MCP_NAME} ${version} for ${MCP_PACKAGE}. Check https://registry.modelcontextprotocol.io by hand.`);
  }
  deps.print(`Listed ${MCP_NAME} ${version}.`);
}

async function publishListing(deps: MCPListingDeps, { publisher, serverJSON, seed, work }: { publisher: string; serverJSON: string; seed: string; work: string }): Promise<void> {
  // mcp-publisher keeps its token under $HOME/.config; this HOME is deleted
  // with `work`.
  const home = join(work, 'home');
  const env = { HOME: home, USERPROFILE: home };
  try {
    const login = await deps.run(publisher, ['login', 'dns', '--domain', MCP_DOMAIN], { cwd: work, env: { ...env, MCP_PRIVATE_KEY: seed } });
    if (login.code !== 0) stop(`mcp-publisher login dns failed: ${login.stderr.trim()}`);
    const published = await deps.run(publisher, ['publish', serverJSON], { cwd: work, env, visible: true });
    if (published.code !== 0) stop('mcp-publisher publish failed; see its output above.');
  } finally {
    const logout = await deps.run(publisher, ['logout'], { cwd: work, env });
    deps.print(`mcp-publisher logout: exit ${logout.code}.`);
  }
}

export async function releaseMCPListing(deps: MCPListingDeps, args: readonly string[]): Promise<void> {
  if (args.length === 1 && args[0] === '--init') {
    initKey(deps);
    return;
  }
  if (args.length > 0) stop(`Usage: ${SCRIPT} [--init]`);
  refuseOutsideOwnerMachine(SCRIPT, deps.env);
  await checkTools(deps.run, SCRIPT, [['git', ['--version']], ['go', ['version']]]);
  const version = await checkReleasedTag(deps.run, deps.root);
  const serverJSON = await checkServerJSON(deps, version);
  const expected = readExpectedKey(deps.root);
  await checkDNS(deps.resolveTXT, expected);
  const work = mkdtempSync(join(tmpdir(), 'mcp-listing-'));
  try {
    const publisher = await buildPublisher(deps.run, work);
    deps.print(readFileSync(serverJSON, 'utf8'));
    if (!await confirm(deps.ask, `List ${MCP_NAME} ${version} in the MCP registry with this server.json?`)) stop('Stopped at your answer. Nothing was published.');
    const seed = await deps.ask({ text: 'MCP registry key (hidden): ', hidden: true });
    if (publicKeyOfSeed(seed) !== expected) stop(`That key is not the one in ${PUBLIC_KEY_FILE}. Nothing was published.`);
    await publishListing(deps, { publisher, serverJSON, seed, work });
  } finally {
    // The module cache is read-only on disk; Go's own clean removes it.
    await deps.run('go', ['clean', '-modcache'], { cwd: work, env: goEnv(work) });
    rmSync(work, { recursive: true, force: true });
  }
  await showListing(deps, version);
}
