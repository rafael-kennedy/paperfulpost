import { defineConfig } from 'vitest/config';
import path from 'node:path';
// eslint-disable-next-line no-restricted-imports -- tool configs sit outside the @/ alias
import { PACK_TESTS } from './vitest.packages.config.ts';

export default defineConfig({
  resolve: {
    alias: {
      '@sdk': path.resolve(import.meta.dirname, 'packages/paperful/src'),
      '@mcp': path.resolve(import.meta.dirname, 'packages/paperful-mcp/src'),
      '@scripts': path.resolve(import.meta.dirname, 'scripts'),
      '@': path.resolve(import.meta.dirname, 'src'),
      'paperfulpost/errors': path.resolve(import.meta.dirname, 'packages/paperful/src/paperful-error.ts'),
      'paperfulpost/webhooks': path.resolve(import.meta.dirname, 'packages/paperful/src/verify-webhook.ts'),
      'paperfulpost/cli-config': path.resolve(import.meta.dirname, 'packages/paperful/src/cli-config.ts'),
      'paperfulpost/node': path.resolve(import.meta.dirname, 'packages/paperful/src/upload-from-path.ts'),
      paperfulpost: path.resolve(import.meta.dirname, 'packages/paperful/src/paperful-client.ts'),
    },
  },
  test: {
    include: ['src/**/*.test.ts', 'src/**/*.test.tsx', 'packages/*/src/**/*.test.ts', 'sdk-repo/scripts/*.test.ts'],
    exclude: ['src/**/*.concurrency.test.ts', 'node_modules/**', ...PACK_TESTS],
    setupFiles: ['src/test-utils/block-network.ts'],
    globalSetup: ['src/test-utils/global-setup.ts'],
    testTimeout: 20000,
    hookTimeout: 60000,
    pool: 'forks',
  },
});
