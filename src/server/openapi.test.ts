// The committed openapi.json is what the routes emit: a route or schema
// change without pnpm openapi:emit fails here, and check-codes holds the
// spec's error codes to the registry.
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { renderOpenAPISpec } from '@/server/create-api-app';

describe('openapi.json', () => {
  it('equals a fresh emit', () => {
    const committed = readFileSync(new URL('../../openapi.json', import.meta.url), 'utf8');
    expect(committed === renderOpenAPISpec(), 'openapi.json is stale: run pnpm openapi:emit').toBe(true);
  });

});
