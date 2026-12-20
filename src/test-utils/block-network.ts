// Tests never reach the network (A8): any fetch to a real host fails loudly.
import { beforeAll } from 'vitest';

beforeAll(() => {
  globalThis.fetch = async (input: string | URL | Request) => {
    const url = input instanceof Request ? input.url : String(input);
    return Promise.reject(new TypeError(`Network blocked in tests: ${url}`));
  };
});

// PFP_DEBUG_ERRORS=1 prints the cause of 500s (fake data only in tests).
(globalThis as { PFP_DEBUG?: boolean }).PFP_DEBUG = process.env['PFP_DEBUG_ERRORS'] === '1';
