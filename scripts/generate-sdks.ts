// pnpm sdks:generate: rewrites the TypeScript SDK's types and the Python
// SDK's generated package from openapi.json (run pnpm openapi:emit first).
// Both are checked against a fresh render by the SDK drift test.
import { mkdir, writeFile } from 'node:fs/promises';
import { dirname } from 'node:path';
import { PYTHON_CLIENT_PATH, renderPythonClient } from './render-python-client.ts';
import { renderSDKTypes, SDK_TYPES_PATH } from './render-sdk-types.ts';

await mkdir(dirname(SDK_TYPES_PATH), { recursive: true });
await writeFile(SDK_TYPES_PATH, await renderSDKTypes());
await renderPythonClient(PYTHON_CLIENT_PATH, 'tmp/sdk-generation');
console.log(`Wrote ${SDK_TYPES_PATH} and ${PYTHON_CLIENT_PATH}.`);
