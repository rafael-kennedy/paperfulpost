// pnpm sdks:generate: rewrites the TypeScript SDK's types, the Python
// SDK's generated package and the Rust SDK's types from openapi.json (run
// pnpm openapi:emit first), and the Rust docs examples program. Each is
// checked against a fresh render by the SDK drift or docs site test.
import { mkdir, writeFile } from 'node:fs/promises';
import { dirname } from 'node:path';
import { PYTHON_CLIENT_PATH, renderPythonClient } from './render-python-client.ts';
import { renderRustSnippets, RUST_SNIPPETS_PATH } from './render-rust-snippets.ts';
import { renderRustTypes, RUST_TYPES_PATH } from './render-rust-types.ts';
import { renderSDKTypes, SDK_TYPES_PATH } from './render-sdk-types.ts';

await mkdir(dirname(SDK_TYPES_PATH), { recursive: true });
await writeFile(SDK_TYPES_PATH, await renderSDKTypes());
await renderPythonClient(PYTHON_CLIENT_PATH, 'tmp/sdk-generation');
renderRustTypes(RUST_TYPES_PATH);
await writeFile(RUST_SNIPPETS_PATH, renderRustSnippets());
console.log(`Wrote ${SDK_TYPES_PATH}, ${PYTHON_CLIENT_PATH}, ${RUST_TYPES_PATH} and ${RUST_SNIPPETS_PATH}.`);
