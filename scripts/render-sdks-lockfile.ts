// The public SDK repository's pnpm-lock.yaml, cut from this repository's
// lockfile at the synced commit: the public importers and every package they
// reach, at the versions locked here. Nothing is resolved afresh, so the
// public tree installs what was tested and audited here. Its root importer
// pins the public package.json's exact dev dependency versions, which must be
// the versions this repository's root resolves.
import { parse, stringify } from 'yaml';
import { z } from 'zod';

const dependencyMap = z.record(z.string(), z.object({ specifier: z.string(), version: z.string() }));
const importerSchema = z.object({
  dependencies: dependencyMap.optional(),
  devDependencies: dependencyMap.optional(),
  optionalDependencies: dependencyMap.optional(),
}).loose();
const versionMap = z.record(z.string(), z.string());
const lockSchema = z.object({
  lockfileVersion: z.string(),
  settings: z.record(z.string(), z.unknown()),
  importers: z.record(z.string(), importerSchema),
  packages: z.record(z.string(), z.unknown()),
  snapshots: z.record(z.string(), z.object({ dependencies: versionMap.optional(), optionalDependencies: versionMap.optional() }).loose()),
}).loose();
const manifestSchema = z.object({ dependencies: versionMap.optional(), devDependencies: versionMap.optional() });
const workspaceSchema = z.object({ packages: z.array(z.string()) }).strict();

type Lock = z.infer<typeof lockSchema>;
type Importer = z.infer<typeof importerSchema>;
type ImporterSection = 'dependencies' | 'devDependencies' | 'optionalDependencies';

const SECTIONS: readonly ImporterSection[] = ['dependencies', 'devDependencies', 'optionalDependencies'];

type SDKsLockfileSources = {
  // This repository's pnpm-lock.yaml at the synced commit.
  readonly privateLock: string;
  // sdk-repo/package.json and sdk-repo/pnpm-workspace.yaml at that commit.
  readonly publicManifest: string;
  readonly publicWorkspace: string;
};

const stopRender = (message: string): never => {
  throw new RangeError(`pnpm-lock.yaml for the SDK repository: ${message}`);
};

// `1.2.3(peer@4.5.6)` is version 1.2.3 resolved with that peer.
const readBareVersion = (version: string): string => version.replace(/\(.*$/u, '');

// The snapshot key a dependency entry points at. An alias entry
// (`string-width-cjs: string-width@4.2.3`) names the package in its value.
function readSnapshotKey(name: string, version: string): string | null {
  if (version.startsWith('link:')) return null;
  return /^\d/u.test(version) ? `${name}@${version}` : version;
}

// `@scope/name@1.2.3(peer@4.5.6)` to `@scope/name@1.2.3`.
function readPackageKey(snapshotKey: string): string {
  const at = snapshotKey.indexOf('@', 1);
  return `${snapshotKey.slice(0, at)}@${readBareVersion(snapshotKey.slice(at + 1))}`;
}

function readRootImporter(lock: Lock, publicManifest: string): Importer {
  const manifest = manifestSchema.parse(JSON.parse(publicManifest));
  const privateRoot = lock.importers['.'] ?? stopRender('this repository has no root importer');
  const findPrivate = (name: string) => SECTIONS.map((section) => privateRoot[section]?.[name]).find((entry) => entry !== undefined);
  const pin = (wanted: Record<string, string> | undefined) => Object.fromEntries(Object.entries(wanted ?? {}).map(([name, specifier]) => {
    const locked = findPrivate(name) ?? stopRender(`${name} is not a dependency of this repository's root`);
    if (readBareVersion(locked.version) !== specifier) stopRender(`sdk-repo/package.json pins ${name} ${specifier}; this repository locks ${readBareVersion(locked.version)}`);
    return [name, { specifier, version: locked.version }];
  }));
  const root: Importer = {};
  if (manifest.dependencies !== undefined) root.dependencies = pin(manifest.dependencies);
  if (manifest.devDependencies !== undefined) root.devDependencies = pin(manifest.devDependencies);
  return root;
}

function listImporterKeys(importer: Importer): string[] {
  return SECTIONS.flatMap((section) => Object.entries(importer[section] ?? {}))
    .map(([name, entry]) => readSnapshotKey(name, entry.version))
    .filter((key) => key !== null);
}

// Every snapshot the importers reach, through dependencies and optional
// dependencies.
function listReachable(lock: Lock, importers: readonly Importer[]): Set<string> {
  const reached = new Set<string>();
  const queue = importers.flatMap(listImporterKeys);
  for (let key = queue.shift(); key !== undefined; key = queue.shift()) {
    if (reached.has(key)) continue;
    const snapshot = lock.snapshots[key] ?? stopRender(`this repository's lockfile has no snapshot ${key}`);
    reached.add(key);
    const children = { ...snapshot.dependencies, ...snapshot.optionalDependencies };
    queue.push(...Object.entries(children).map(([name, version]) => readSnapshotKey(name, version)).filter((child) => child !== null));
  }
  return reached;
}

// Each entry of a top-level section (importers, packages, snapshots) as
// pnpm wrote it, by key, so the public lockfile keeps pnpm's own layout and
// its entries are this repository's, byte for byte.
function splitEntries(text: string, section: string): Map<string, string> {
  const start = text.indexOf(`\n${section}:\n\n`);
  if (start < 0) stopRender(`no ${section} section`);
  const from = start + section.length + 4;
  const end = text.slice(from).search(/\n\S/u);
  const body = end < 0 ? text.slice(from) : text.slice(from, from + end);
  return new Map(body.trimEnd().split(/\n\n(?= {2}\S)/u).map((block) => {
    const key = Object.keys(z.record(z.string(), z.unknown()).parse(parse(block)))[0] ?? stopRender(`an empty ${section} entry`);
    return [key, block];
  }));
}

function pickEntries(text: string, section: string, wanted: ReadonlySet<string>): string[] {
  const entries = splitEntries(text, section);
  const missing = [...wanted].filter((key) => !entries.has(key));
  if (missing.length > 0) stopRender(`this repository's lockfile has no ${section} entry ${missing.join(', ')}`);
  return [...entries].filter(([key]) => wanted.has(key)).map(([, block]) => block);
}

const formatSection = (name: string, blocks: readonly string[]): string => [`${name}:`, ...blocks].join('\n\n');

export function renderSDKsLockfile({ privateLock, publicManifest, publicWorkspace }: SDKsLockfileSources): string {
  const lock = lockSchema.parse(parse(privateLock));
  const folders = workspaceSchema.parse(parse(publicWorkspace)).packages;
  const root = readRootImporter(lock, publicManifest);
  const importers = [root, ...folders.map((folder) => lock.importers[folder] ?? stopRender(`this repository's lockfile has no importer ${folder}`))];
  const snapshots = listReachable(lock, importers);
  const rootBlock = stringify({ '.': root }, { lineWidth: 0, singleQuote: true }).trimEnd().split('\n').map((line) => `  ${line}`).join('\n');
  // No `overrides`: they serve this repository's tools, and a frozen install
  // fails when the lockfile's differ from the public workspace's (none).
  const header = stringify({ lockfileVersion: lock.lockfileVersion }, { singleQuote: true }) + '\n' + stringify({ settings: lock.settings });
  return `${[
    header.trimEnd(),
    formatSection('importers', [rootBlock, ...pickEntries(privateLock, 'importers', new Set(folders))]),
    formatSection('packages', pickEntries(privateLock, 'packages', new Set([...snapshots].map(readPackageKey)))),
    formatSection('snapshots', pickEntries(privateLock, 'snapshots', snapshots)),
  ].join('\n\n')}\n`;
}
