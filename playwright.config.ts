// The @critical browser tests run against the full local stack (pnpm dev):
// Postgres, the Workers on 8787 (api, vault, pdf) and 8789 (files), and
// Vite's stand-in embedder on 5173, seeded with the developer account
// scenario. The wait is on the API, which starts last; its 401 counts as up.
import { defineConfig } from '@playwright/test';

// Rule 5 waiver: Playwright requires a default export.
export default defineConfig({
  testDir: 'e2e',
  testMatch: '**/*.e2e.ts',
  timeout: 60_000,
  fullyParallel: false,
  workers: 1,
  use: {
    baseURL: 'http://localhost:8787',
    trace: 'off',
    ...(process.env['PLAYWRIGHT_CHROMIUM_PATH'] === undefined ? {} : { launchOptions: { executablePath: process.env['PLAYWRIGHT_CHROMIUM_PATH'] } }),
  },
  webServer: {
    command: 'pnpm setup:local && pnpm db:seed && pnpm dev',
    url: 'http://localhost:8787/v1/signature_requests',
    reuseExistingServer: true,
    timeout: 120_000,
  },
});
