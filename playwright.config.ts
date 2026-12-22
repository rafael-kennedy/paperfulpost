// The @critical browser tests run against the full local stack (pnpm dev):
// Postgres, the Workers on 8787 (api, vault, pdf) and 8789 (files), and
// Vite's stand-in embedder on 5173, seeded with the developer account
// scenario. The wait is on Vite, which pnpm dev starts last, once the API
// and the files origin answer (scripts/run-dev.mjs).
//
// The production smoke test runs only when it is named, as the deploy does,
// and then alone and with no local stack. Workers inherit the variable:
// their command line does not name the file.
import { defineConfig } from '@playwright/test';

const SMOKE_FILES = '**/production-smoke.e2e.ts';
if (process.argv.some((argument) => argument.includes('production-smoke'))) process.env['PFP_PRODUCTION_SMOKE'] = 'on';
const production = process.env['PFP_PRODUCTION_SMOKE'] === 'on';

// Rule 5 waiver: Playwright requires a default export.
export default defineConfig({
  testDir: 'e2e',
  testMatch: production ? SMOKE_FILES : '**/*.e2e.ts',
  testIgnore: production ? [] : [SMOKE_FILES],
  timeout: 60_000,
  fullyParallel: false,
  workers: 1,
  use: {
    baseURL: 'http://localhost:8787',
    trace: 'off',
    ...(process.env['PLAYWRIGHT_CHROMIUM_PATH'] === undefined ? {} : { launchOptions: { executablePath: process.env['PLAYWRIGHT_CHROMIUM_PATH'] } }),
  },
  ...(production ? {} : {
    webServer: {
      command: 'pnpm setup:local && pnpm db:seed && pnpm dev',
      url: 'http://localhost:5173/e2e/embed-example.html',
      reuseExistingServer: true,
      timeout: 120_000,
    },
  }),
});
