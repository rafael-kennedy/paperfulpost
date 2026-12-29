// `pnpm test:packages`: the tests that pack and install the published
// packages. They build, so they are not part of `pnpm test`, which excludes
// this list; the `packages` CI job runs them. No database.
import path from 'node:path';
import { defineConfig } from 'vitest/config';

export const PACK_TESTS = ['src/devtools/package-contents.test.ts', 'src/devtools/sdks-sync.test.ts'];

export default defineConfig({
  // The sync test drives scripts/sdks-sync.ts.
  resolve: {
    alias: {
      '@scripts': path.resolve(import.meta.dirname, 'scripts'),
      '@': path.resolve(import.meta.dirname, 'src'),
    },
  },
  test: {
    include: PACK_TESTS,
    setupFiles: ['src/test-utils/block-network.ts'],
    testTimeout: 60000,
    pool: 'forks',
    // They build in place (packages/*/dist), so one file at a time.
    fileParallelism: false,
  },
});
