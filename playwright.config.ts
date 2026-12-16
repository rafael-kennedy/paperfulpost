// The @critical browser test runs against the full local stack: Postgres,
// both Wrangler processes (api and vault) and Vite, seeded with the
// developer account scenario. Plan 0002 unit 3 adds the e2e folder, the
// test:e2e script and the signer page this config serves.
import { defineConfig } from '@playwright/test';

// Rule 5 waiver: Playwright requires a default export.
export default defineConfig({
  testDir: 'e2e',
  testMatch: '**/*.e2e.ts',
  timeout: 60_000,
  fullyParallel: false,
  workers: 1,
  use: {
    baseURL: 'http://localhost:5173',
    trace: 'off',
    ...(process.env['PLAYWRIGHT_CHROMIUM_PATH'] === undefined ? {} : { launchOptions: { executablePath: process.env['PLAYWRIGHT_CHROMIUM_PATH'] } }),
  },
  webServer: {
    command: 'pnpm setup:local && pnpm db:seed && pnpm dev',
    url: 'http://localhost:5173',
    reuseExistingServer: true,
    timeout: 120_000,
  },
});
