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

  // A pattern in the spec is what validators, mock servers and generators
  // enforce: one that cannot match refuses every valid request (verify-33,
  // V33-4). Each must compile as an ECMAScript regex, with and without the
  // u flag (a JSON Schema pattern carries no flags), and accept a value the
  // API accepts. A new pattern needs an example here.
  it('has patterns that compile and accept a valid value', () => {
    const examples: Readonly<Record<string, string>> = {
      '^-?\\d+$': '-1',
      '^-?\\d+(\\.\\d+)?([eE][-+]?\\d+)?$': '5e-05',
      '^[A-Z]{2}$': 'CA',
      '^\\d{5}(-\\d{4})?$': '12345',
      '^evt_[A-Za-z0-9]{1,64}$': 'evt_abc',
      '^file_[A-Za-z0-9]{1,64}$': 'file_abc',
      '^sr_[A-Za-z0-9]{1,64}$': 'sr_abc',
      '^we_[A-Za-z0-9]{1,64}$': 'we_abc',
    };
    const patterns = new Set<string>();
    JSON.parse(renderOpenAPISpec(), (key, value: unknown) => {
      if (key === 'pattern' && typeof value === 'string') patterns.add(value);
      return value;
    });
    expect(patterns.size).toBeGreaterThan(0);
    for (const pattern of patterns) {
      const example = examples[pattern];
      expect(example, `no example for pattern ${pattern}`).toBeDefined();
      expect(new RegExp(pattern, 'u').test(example ?? ''), `${pattern} (u flag) refuses ${example ?? ''}`).toBe(true);
      expect(new RegExp(pattern).test(example ?? ''), `${pattern} refuses ${example ?? ''}`).toBe(true);
    }
  });
});
