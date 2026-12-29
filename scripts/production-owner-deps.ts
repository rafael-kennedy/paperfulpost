// Node-only. The real Cloudflare, Neon and database connections for the
// production scripts, from the owner's shell.
import pg from 'pg';
import { createCloudflareAPI, createNeonAPI, readCloudflareToken, type CloudflareAPI, type NeonAPI } from './production-apis.ts';
import { readRequiredEnv, runCommand } from './production-terminal.ts';
import { createClientRunner } from './open-local-database.ts';
import type { SQLRunner } from '@/database/apply-database';

export async function readOwnerCloudflare(): Promise<CloudflareAPI> {
  const accountID = readRequiredEnv('CLOUDFLARE_ACCOUNT_ID', 'your Cloudflare account ID (docs/runbooks/first-deploy.md, Before you start).');
  return createCloudflareAPI({ accountID, token: await readCloudflareToken(runCommand, process.env), fetcher: fetch });
}

export function readOwnerNeon(): NeonAPI {
  return createNeonAPI({
    apiKey: readRequiredEnv('NEON_API_KEY', 'the Neon API key, from your password manager.'),
    projectID: readRequiredEnv('NEON_PROJECT_ID', 'the Neon project ID (Neon console, the project, Settings, General).'),
    fetcher: fetch,
  });
}

export function readOwnerURL(): string {
  return readRequiredEnv('NEON_OWNER_URL', 'the Neon owner connection string, from your password manager.');
}

export async function openOwnerDatabase(): Promise<{ readonly runner: SQLRunner; readonly close: () => Promise<void> }> {
  const client = new pg.Client({ connectionString: readOwnerURL() });
  await client.connect();
  return { runner: createClientRunner(client), close: async () => client.end() };
}
