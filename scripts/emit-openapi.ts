// pnpm openapi:emit: writes openapi.json from the routes' own schemas.
// openapi.test.ts fails when the committed file differs from a fresh emit,
// and check-codes reads it to hold the error codes to the registry.
import { writeFile } from 'node:fs/promises';
import { renderOpenAPISpec } from '@/server/create-api-app';

await writeFile(new URL('../openapi.json', import.meta.url), renderOpenAPISpec());
console.log('Wrote openapi.json.');
