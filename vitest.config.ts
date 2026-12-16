import { defineConfig } from 'vitest/config';
import path from 'node:path';

// Unit 0 deviation: OnlyHuman's globalSetup (database) is not copied; unit 1
// restores one for paperfulpost's schema.
export default defineConfig({
  resolve: { alias: { '@': path.resolve(import.meta.dirname, 'src') } },
  test: {
    include: ['src/**/*.test.ts', 'src/**/*.test.tsx'],
    exclude: ['src/**/*.concurrency.test.ts', 'node_modules/**'],
    setupFiles: ['src/test-utils/block-network.ts'],
    testTimeout: 20000,
    hookTimeout: 60000,
    pool: 'forks',
  },
});
