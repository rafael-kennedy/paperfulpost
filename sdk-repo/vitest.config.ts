// The packages' own tests, in the public SDK repository. No aliases: the MCP
// package imports `paperfulpost` from the SDK's dist/, as an installer would,
// so build the SDK first (`pnpm build:sdk`). No database and no global setup.
// The release scripts' tests stub every command and request.
import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    include: ['packages/*/src/**/*.test.ts', 'scripts/*.test.ts'],
    exclude: ['**/node_modules/**', '**/dist/**'],
    testTimeout: 20000,
    pool: 'forks',
  },
});
