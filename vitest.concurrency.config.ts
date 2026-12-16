import { defineConfig } from 'vitest/config';
import path from 'node:path';

// The concurrency suite: real parallel connections on local Postgres, as the
// real login roles (plan 0003, Tests). Needs Postgres; the default suite
// does not.
export default defineConfig({
  resolve: { alias: { '@': path.resolve(import.meta.dirname, 'src') } },
  test: {
    include: ['src/**/*.concurrency.test.ts'],
    testTimeout: 60000,
    hookTimeout: 120000,
    pool: 'forks',
    fileParallelism: false,
  },
});
