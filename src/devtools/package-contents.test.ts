// The packages as a registry would get them: check-packages.mjs packs all
// four and checks their files, then the npm tarballs and the Python wheel are
// installed away from the repository and used. Breaks on a file that must not
// ship or is missing, a crate that does not compile alone, a broken bin or
// export, and a runtime import of a dependency that is not declared.
//
// Run by `pnpm test:packages`, not `pnpm test`: it builds, and it needs uv,
// cargo and the pnpm store that `pnpm install --frozen-lockfile` filled.
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { parse, stringify } from 'yaml';

const work = mkdtempSync(join(tmpdir(), 'paperfulpost-packages-'));
const out = join(work, 'out');

function run(command: string, args: readonly string[], cwd = process.cwd()): string {
  const result = spawnSync(command, args, { cwd, encoding: 'utf8' });
  expect(result.status, `${command} ${args.join(' ')}\n${result.stdout}${result.stderr}`).toBe(0);
  return result.stdout;
}

type Manifest = { readonly version: string; readonly exports?: Record<string, { readonly default?: string }> };
const readManifest = (folder: string): Manifest => JSON.parse(readFileSync(`packages/${folder}/package.json`, 'utf8')) as Manifest;

type Lock = {
  overrides: Record<string, string>;
  importers: Record<string, { dependencies: Record<string, { specifier: string; version: string }> }>;
  packages: Record<string, unknown>;
  snapshots: Record<string, unknown>;
};

// A project that depends on the two tarballs, with a lockfile cut from the
// repository's, so only locked versions resolve. `pnpm add --offline` would
// need registry metadata, which a frozen install never downloads.
function writeSmokeProject(project: string): void {
  const lock = parse(readFileSync('pnpm-lock.yaml', 'utf8')) as Lock;
  const version = readManifest('paperful').version;
  const locked = lock.importers['packages/paperful-mcp']?.dependencies ?? {};
  const specifiers = Object.fromEntries(['paperfulpost', 'paperfulpost-mcp'].map((name) => [name, `file:../out/npm/${name}-${version}.tgz`]));
  for (const [name, specifier] of Object.entries(specifiers)) {
    const tarball = readFileSync(join(out, 'npm', `${name}-${version}.tgz`));
    const integrity = `sha512-${createHash('sha512').update(tarball).digest('base64')}`;
    const key = `${name}@${specifier}`;
    lock.packages[key] = { resolution: { integrity, tarball: specifier }, version, hasBin: true };
  }
  const sdk = specifiers['paperfulpost'] ?? '';
  const needs = Object.entries(locked).map(([name, entry]) => [name, name === 'paperfulpost' ? sdk : entry.version]);
  const sdkKey = `paperfulpost@${sdk}`;
  const mcpKey = `paperfulpost-mcp@${specifiers['paperfulpost-mcp'] ?? ''}`;
  lock.snapshots[sdkKey] = {};
  lock.snapshots[mcpKey] = { dependencies: Object.fromEntries(needs) };
  lock.overrides = { paperfulpost: sdk };
  lock.importers = { '.': { dependencies: Object.fromEntries(Object.entries(specifiers).map(([name, specifier]) => [name, { specifier, version: specifier }])) } };
  mkdirSync(project);
  writeFileSync(join(project, 'package.json'), JSON.stringify({ name: 'smoke', private: true, type: 'module', dependencies: specifiers, pnpm: { overrides: lock.overrides } }));
  writeFileSync(join(project, 'pnpm-lock.yaml'), stringify(lock));
}

beforeAll(() => {
  // --allow-dirty so it runs on a working tree; CI's tree is clean.
  run(process.execPath, ['packages/tools/check-packages.mjs', out, '--allow-dirty']);
}, 600_000);

afterAll(() => { rmSync(work, { recursive: true, force: true }); });

describe('the packed npm packages', () => {
  const project = join(work, 'project');

  beforeAll(() => {
    writeSmokeProject(project);
    run('pnpm', ['install', '--offline', '--frozen-lockfile', '--ignore-scripts'], project);
  }, 120_000);

  it('install a CLI that runs and exports that all import', () => {
    expect(run(join(project, 'node_modules/.bin/paperfulpost'), ['--help'], project)).toMatch(/^paperfulpost: the command line/u);
    const paths = Object.entries(readManifest('paperful').exports ?? {}).filter(([, target]) => target.default !== undefined);
    const imports = paths.map(([path]) => `await import('paperfulpost${path.slice(1)}');`).join('\n');
    run(process.execPath, ['--input-type=module', '--eval', imports], project);
  });

  it('install an MCP server that lists its tools over stdio', async () => {
    const client = new Client({ name: 'smoke', version: '0.0.0' });
    await client.connect(new StdioClientTransport({
      command: join(project, 'node_modules/.bin/paperfulpost-mcp'),
      cwd: project,
      // Listing tools calls no API; the server only insists on a test key.
      env: { PATH: process.env['PATH'] ?? '', PAPERFUL_KEY: 'pfp_test_smoke' },
    }));
    const { tools } = await client.listTools();
    await client.close();
    expect(tools.length).toBeGreaterThan(0);
  }, 30_000);
});

describe('the built Python wheel', () => {
  it('imports with only its locked dependencies', () => {
    const requirements = join(work, 'requirements.txt');
    const venv = join(work, 'venv');
    const python = join(venv, 'bin/python');
    const project = resolve('packages/python');
    run('uv', ['export', '--frozen', '--no-dev', '--no-emit-project', '--project', project, '--output-file', requirements]);
    // The oldest Python the package claims, so the claim is what is tested.
    const floor = /^requires-python = ">=([\d.]+)"$/mu.exec(readFileSync(join(project, 'pyproject.toml'), 'utf8'))?.[1] ?? '';
    run('uv', ['venv', '--python', floor, venv]);
    // Hashes and wheels only: locked files, and no build script runs.
    run('uv', ['pip', 'install', '--python', python, '--require-hashes', '--only-binary', ':all:', '--requirement', requirements]);
    run('uv', ['pip', 'install', '--python', python, '--no-deps', join(out, 'python', `paperfulpost-${readManifest('paperful').version}-py3-none-any.whl`)]);
    const importAll = 'import importlib, pkgutil, paperfulpost\nfor module in pkgutil.walk_packages(paperfulpost.__path__, "paperfulpost."): importlib.import_module(module.name)';
    run(python, ['-I', '-c', importAll], work);
  }, 180_000);
});
