// What the registries would get: one version everywhere it is written, an
// MCP listing the registry accepts, and a shrinkwrap that matches the lockfile.
import { readdirSync, readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { renderMCPShrinkwrap, SHRINKWRAP_PATH } from '@scripts/render-mcp-shrinkwrap';

const read = (path: string): string => readFileSync(path, 'utf8');
const readJSON = (path: string): unknown => JSON.parse(read(path));
const tomlVersion = (path: string): string | undefined => /^version = "([^"]+)"$/mu.exec(read(path))?.[1];

type Manifest = { readonly name: string; readonly version: string; readonly mcpName?: string };
type Listing = { readonly name: string; readonly description: string; readonly version: string; readonly packages: readonly { readonly identifier: string; readonly version: string }[] };

const sdk = readJSON('packages/paperful/package.json') as Manifest;
const mcp = readJSON('packages/paperful-mcp/package.json') as Manifest;
const listing = readJSON('packages/paperful-mcp/server.json') as Listing;

describe('published packages', () => {
  it('carry one version in every manifest, the listing, the MCP handshake and every pinned command', () => {
    expect({
      mcp: mcp.version,
      python: tomlVersion('packages/python/pyproject.toml'),
      rust: tomlVersion('packages/rust/Cargo.toml'),
      listing: listing.version,
      listed: listing.packages.map((entry) => entry.version),
      handshake: /name: 'paperfulpost-mcp', version: '([^']+)'/u.exec(read('packages/paperful-mcp/src/create-mcp-server.ts'))?.[1],
    }).toEqual({ mcp: sdk.version, python: sdk.version, rust: sdk.version, listing: sdk.version, listed: [sdk.version], handshake: sdk.version });
    const docs = readdirSync('docs-site', { recursive: true, encoding: 'utf8' }).filter((name) => name.endsWith('.md')).map((name) => `docs-site/${name}`);
    const pages = [...docs, ...['paperful', 'paperful-mcp', 'python', 'rust'].map((folder) => `packages/${folder}/README.md`)];
    const pins = pages.flatMap((page) => [...read(page).matchAll(/\bpaperfulpost(?:-mcp)?@(\d[\w.-]*\w)/gu)].map((match) => `${page} ${match[1] ?? ''}`));
    expect(pins.length).toBeGreaterThan(0);
    expect(pins.filter((pin) => !pin.endsWith(` ${sdk.version}`))).toEqual([]);
  });

  it('list the MCP server under the name its package claims', () => {
    expect([listing.name, mcp.mcpName, listing.packages.map((entry) => entry.identifier)]).toEqual(['com.paperfulpost/mcp', 'com.paperfulpost/mcp', [mcp.name]]);
    // The registry refuses a longer one, after the packages are already out.
    expect(listing.description.length).toBeLessThanOrEqual(100);
  });

  it('ship the MCP dependencies that are locked', () => {
    expect(read(SHRINKWRAP_PATH) === renderMCPShrinkwrap(), `${SHRINKWRAP_PATH} is stale: run pnpm mcp:shrinkwrap`).toBe(true);
  });
});
