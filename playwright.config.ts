// The @critical browser tests run against the full local stack (pnpm dev):
// Postgres, the Workers on 8787 (api, vault, pdf) and 8789 (files), and
// Vite's stand-in embedder on 5173, seeded with the developer account
// scenario. The wait is on Vite, which pnpm dev starts last, once the API
// and the files origin answer (scripts/run-dev.mjs).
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
    url: 'http://localhost:5173/e2e/embed-example.html',
    reuseExistingServer: true,
    timeout: 120_000,
  },
});
