// Generated artifacts come from the API's own route definitions and may
// not drift (plan 0002, unit 16): openapi.json is checked in
// openapi.test.ts; here the TypeScript SDK's types, the Python SDK's
// generated package and the Rust SDK's types must equal a fresh render of
// it, and the TypeScript
// package must build and run as published (relative .ts imports rewritten
// to .js, the shebang kept). Breaks when a route changes and
// pnpm openapi:emit and pnpm sdks:generate are not both run.
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, relative } from 'node:path';
import { describe, expect, it } from 'vitest';
import { PYTHON_CLIENT_PATH, renderPythonClient } from '@scripts/render-python-client';
import { renderRustTypes, RUST_TYPES_PATH } from '@scripts/render-rust-types';
import { renderSDKTypes, SDK_TYPES_PATH } from '@scripts/render-sdk-types';

function listFiles(directory: string): string[] {
  return readdirSync(directory).flatMap((name) => {
    const path = join(directory, name);
    return statSync(path).isDirectory() ? listFiles(path) : [path];
  }).filter((path) => !path.includes('__pycache__'));
}

describe('generated SDK code', () => {
  it('TypeScript types equal a fresh render of openapi.json', async () => {
    expect(readFileSync(SDK_TYPES_PATH, 'utf8') === await renderSDKTypes(), `${SDK_TYPES_PATH} is stale: run pnpm sdks:generate`).toBe(true);
  });

  it('the Python package equals a fresh render of openapi.json', async () => {
    const work = mkdtempSync(join(tmpdir(), 'paperful-python-'));
    const fresh = join(work, 'generated');
    await renderPythonClient(fresh, work);
    const committed = listFiles(PYTHON_CLIENT_PATH).map((path) => relative(PYTHON_CLIENT_PATH, path)).sort();
    expect(listFiles(fresh).map((path) => relative(fresh, path)).sort(), `${PYTHON_CLIENT_PATH} is stale: run pnpm sdks:generate`).toEqual(committed);
    const changed = committed.filter((path) => readFileSync(join(fresh, path), 'utf8') !== readFileSync(join(PYTHON_CLIENT_PATH, path), 'utf8'));
    expect(changed, 'changed generated files: run pnpm sdks:generate').toEqual([]);
  }, 120_000);

  // The first run compiles the generator (typify); pnpm test:rust, run
  // before pnpm test in CI, has built it already.
  it('the Rust types equal a fresh render of openapi.json', () => {
    const fresh = join(mkdtempSync(join(tmpdir(), 'paperful-rust-')), 'api_types.rs');
    renderRustTypes(fresh);
    expect(readFileSync(fresh, 'utf8') === readFileSync(RUST_TYPES_PATH, 'utf8'), `${RUST_TYPES_PATH} is stale: run pnpm sdks:generate`).toBe(true);
  }, 600_000);
});

describe('the TypeScript package as published', () => {
  it('builds with tsc and its binary runs', () => {
    const out = mkdtempSync(join(tmpdir(), 'paperful-build-'));
    const build = spawnSync('pnpm', ['exec', 'tsc', '-p', 'packages/paperful/tsconfig.build.json', '--outDir', out], { encoding: 'utf8' });
    expect(build.status, build.stdout + build.stderr).toBe(0);
    const run = spawnSync(process.execPath, [join(out, 'cli-main.js'), '--help'], { encoding: 'utf8' });
    expect([run.status, run.stdout.startsWith('paperful: the paperfulpost command line')]).toEqual([0, true]);
    expect(readFileSync(join(out, 'cli-main.js'), 'utf8').startsWith('#!/usr/bin/env node')).toBe(true);
  }, 60_000);
});
