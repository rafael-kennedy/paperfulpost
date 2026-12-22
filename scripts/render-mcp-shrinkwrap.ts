// The MCP package's npm-shrinkwrap.json, so `npx paperfulpost-mcp` installs
// the dependency versions that were tested. It is derived from
// pnpm-lock.yaml offline: npm cannot resolve the tree itself before
// `paperfulpost` is on the registry. That one entry therefore carries no
// integrity hash.
import { readFileSync } from 'node:fs';
import { parse } from 'yaml';
import { z } from 'zod';

export const SHRINKWRAP_PATH = 'packages/paperful-mcp/npm-shrinkwrap.json';
const REGISTRY = 'https://registry.npmjs.org';

const names = z.record(z.string(), z.string());
const lockSchema = z.object({
  importers: z.record(z.string(), z.object({ dependencies: z.record(z.string(), z.object({ version: z.string() })).optional() })),
  packages: z.record(z.string(), z.object({
    resolution: z.object({ integrity: z.string() }),
    engines: names.optional(),
    cpu: z.array(z.string()).optional(),
    os: z.array(z.string()).optional(),
    peerDependencies: names.optional(),
    peerDependenciesMeta: z.record(z.string(), z.object({ optional: z.boolean().optional() })).optional(),
  })),
  snapshots: z.record(z.string(), z.object({ dependencies: names.optional(), optionalDependencies: names.optional() })),
});
const manifestSchema = z.object({
  name: z.string(),
  version: z.string(),
  license: z.string(),
  engines: names,
  bin: names,
  dependencies: names.optional(),
});

type Lock = z.infer<typeof lockSchema>;
// snapshot is the pnpm version string, peer suffix included.
type Wanted = { readonly name: string; readonly snapshot: string; readonly optional: boolean; readonly from: string };
type Placed = { readonly version: string; optional: boolean; readonly entry: Record<string, unknown> };

const bareVersion = (snapshot: string): string => snapshot.replace(/\(.*$/u, '');

function readManifest(folder: string) {
  return manifestSchema.parse(JSON.parse(readFileSync(`${folder}/package.json`, 'utf8')));
}

// Where Node would find `name` from the package at `from`.
function findPlaced(tree: ReadonlyMap<string, Placed>, from: string, name: string): Placed | undefined {
  for (let base = from; ; base = base.slice(0, Math.max(base.lastIndexOf('/node_modules/'), 0))) {
    const found = tree.get(`${base === '' ? '' : `${base}/`}node_modules/${name}`);
    if (found !== undefined || base === '') return found;
  }
}

function readEntry(lock: Lock, wanted: Wanted): { entry: Record<string, unknown>; needs: Omit<Wanted, 'from'>[] } {
  const version = bareVersion(wanted.snapshot);
  const locked = new Map(Object.entries(lock.packages)).get(`${wanted.name}@${version}`);
  const snapshot = new Map(Object.entries(lock.snapshots)).get(`${wanted.name}@${wanted.snapshot}`);
  if (locked === undefined || snapshot === undefined) throw new RangeError(`pnpm-lock.yaml has no ${wanted.name}@${wanted.snapshot}`);
  const { resolution, ...declared } = locked;
  // npm does not install an optional peer on its own, even where pnpm
  // resolved one from elsewhere in the workspace.
  const isWanted = ([name]: [string, string]) => locked.peerDependenciesMeta?.[name]?.optional !== true;
  const needs = [
    ...Object.entries(snapshot.dependencies ?? {}).filter(isWanted).map(([name, child]) => ({ name, snapshot: child, optional: wanted.optional })),
    ...Object.entries(snapshot.optionalDependencies ?? {}).filter(isWanted).map(([name, child]) => ({ name, snapshot: child, optional: true })),
  ];
  // A resolved peer is listed by pnpm as a dependency; npm keeps it as a peer.
  const ownRanges = (from: Record<string, string> | undefined) => Object.entries(from ?? {}).filter(([name]) => locked.peerDependencies?.[name] === undefined).map(([name, child]) => [name, bareVersion(child)]);
  const dependencies = ownRanges(snapshot.dependencies);
  const optionalDependencies = ownRanges(snapshot.optionalDependencies);
  const basename = wanted.name.slice(wanted.name.indexOf('/') + 1);
  return {
    needs,
    entry: {
      version,
      resolved: `${REGISTRY}/${wanted.name}/-/${basename}-${version}.tgz`,
      integrity: resolution.integrity,
      ...(dependencies.length === 0 ? {} : { dependencies: Object.fromEntries(dependencies) }),
      ...(optionalDependencies.length === 0 ? {} : { optionalDependencies: Object.fromEntries(optionalDependencies) }),
      ...declared,
    },
  };
}

function sdkEntry(): Record<string, unknown> {
  const { name, version, license, engines, bin } = readManifest('packages/paperful');
  return { version, resolved: `${REGISTRY}/${name}/-/${name}-${version}.tgz`, license, bin, engines };
}

// Breadth first, each package as high in node_modules as it can sit
// without changing what an already placed package resolves.
function placeAll(lock: Lock, direct: readonly Wanted[]): Map<string, Placed> {
  const tree = new Map<string, Placed>();
  const queue = [...direct];
  for (let next = queue.shift(); next !== undefined; next = queue.shift()) {
    const isSDK = next.name === 'paperfulpost';
    const version = isSDK ? readManifest('packages/paperful').version : bareVersion(next.snapshot);
    const found = findPlaced(tree, next.from, next.name);
    if (found?.version === version) {
      found.optional &&= next.optional;
      continue;
    }
    const path = `${found === undefined || next.from === '' ? '' : `${next.from}/`}node_modules/${next.name}`;
    const { entry, needs } = isSDK ? { entry: sdkEntry(), needs: [] } : readEntry(lock, next);
    tree.set(path, { version, optional: next.optional, entry });
    queue.push(...needs.map((need) => ({ ...need, from: path })));
  }
  return tree;
}

export function renderMCPShrinkwrap(): string {
  const lock = lockSchema.parse(parse(readFileSync('pnpm-lock.yaml', 'utf8')));
  const manifest = readManifest('packages/paperful-mcp');
  const sdkVersion = readManifest('packages/paperful').version;
  const locked = lock.importers['packages/paperful-mcp']?.dependencies ?? {};
  const direct = Object.entries(locked).map(([name, { version }]) => ({ name, snapshot: version, optional: false, from: '' }));
  const tree = placeAll(lock, direct);
  const { name, version, license, bin, engines } = manifest;
  // What pnpm pack writes into the published manifest.
  const dependencies = Object.fromEntries(Object.entries(manifest.dependencies ?? {}).map(([dependency, range]) => [dependency, range === 'workspace:*' ? sdkVersion : range]));
  const root: [string, Record<string, unknown>] = ['', { name, version, license, dependencies, bin, engines }];
  const installed = [...tree]
    .toSorted(([left], [right]) => (left < right ? -1 : 1))
    .map(([path, placed]): [string, Record<string, unknown>] => [path, placed.optional ? { ...placed.entry, optional: true } : placed.entry]);
  const packages = Object.fromEntries([root, ...installed]);
  return `${JSON.stringify({ name, version, lockfileVersion: 3, requires: true, packages }, null, 2)}\n`;
}
