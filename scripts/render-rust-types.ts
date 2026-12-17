// The Rust SDK's generated types, rendered from openapi.json by typify
// through the checked-in generator packages/rust/codegen (run with cargo,
// the SDK's own toolchain). pnpm sdks:generate writes them to
// packages/rust/src/generated/api_types.rs; the SDK drift test renders
// them again into a temporary file and fails on any difference.
import { spawnSync } from 'node:child_process';
import { resolve } from 'node:path';

export const RUST_TYPES_PATH = 'packages/rust/src/generated/api_types.rs';
const RUST_MANIFEST = 'packages/rust/Cargo.toml';

export function renderRustTypes(outputPath: string): void {
  const run = spawnSync('cargo', [
    'run', '--quiet', '--locked', '--manifest-path', RUST_MANIFEST, '-p', 'paperful-codegen', '--',
    resolve('openapi.json'), resolve(outputPath),
  ], { encoding: 'utf8' });
  if (run.status !== 0) {
    console.error(`paperful-codegen failed:\n${run.stdout}\n${run.stderr}`);
    process.exit(1);
  }
}
