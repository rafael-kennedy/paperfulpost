// pnpm db:seed: wipes the local database's data and seeds the developer
// account scenario, sealing with the local vault keys and hashing with the
// local peppers from .dev.vars. Local only: refuses any other server.
import { mkdir, writeFile } from 'node:fs/promises';
import { computeHMAC } from '@/crypto/crypto-contract';
import { generatePlatformSettings } from '@/platform-settings/generate-platform-settings';
import { platformSettingsTable } from '@/platform-settings/platform-settings-schema';
import { createRng } from '@/seed/create-rng';
import { insertGeneratedRow } from '@/seed/insert-generated-row';
import { createScenarioContext } from '@/seed/scenarios/scenario-builders';
import { scenarioDeveloperAccount } from '@/seed/scenarios/scenario-developer-account';
import { createVaultApp } from '@/vault/create-vault-app';
import { createVaultClient } from '@/vault/vault-contract';
import { importAESKey } from '@/vault/vault-crypto';
import { createClientRunner, LOCAL_DATABASE_NAME, openSuperuserClient, readDevVars, readLocalDatabaseName } from './open-local-database.ts';

const apiVars = await readDevVars('api');
const vaultVars = await readDevVars('vault');
const required = [
  apiVars['API_KEY_PEPPER'], apiVars['SIGNER_LINK_PEPPER'], vaultVars['DOCUMENT_KEK'], vaultVars['ACCOUNT_KEY_KEK'], vaultVars['WEBHOOK_SECRET_KEK'], vaultVars['ACCOUNT_SECRET_KEK'],
];
const [apiKeyPepper, signerLinkPepper, documentKEK, accountKeyKEK, webhookSecretKEK, accountSecretKEK] = required;
if (apiKeyPepper === undefined || signerLinkPepper === undefined || documentKEK === undefined || accountKeyKEK === undefined || webhookSecretKEK === undefined
  || accountSecretKEK === undefined) {
  console.error('Run pnpm setup:local first.');
  process.exit(1);
}

const keys = {
  documentKEK: await importAESKey(documentKEK), accountKeyKEK: await importAESKey(accountKeyKEK), webhookSecretKEK: await importAESKey(webhookSecretKEK),
  accountSecretKEK: await importAESKey(accountSecretKEK),
  receiptKeys: { live: null, test: null },
};
const vaultApp = createVaultApp({ resolveKeys: async () => keys });

const databaseName = readLocalDatabaseName();
const client = await openSuperuserClient(databaseName);
const runner = createClientRunner(client);
const tables = await runner.query<{ name: string }>(`
  select format('%I.%I', schemaname, tablename) as name from pg_tables
  where schemaname = 'public' and tablename not in ('__migrations')`);
await runner.exec(`truncate ${tables.map((table) => table.name).join(', ')} restart identity cascade`);

const context = createScenarioContext(async (text, params = []) => (await client.query(text, params)).rows, {
  vault: createVaultClient(async (request) => vaultApp.fetch(request)),
  hashAPIKey: async (raw) => computeHMAC(apiKeyPepper, raw),
  hashLinkToken: async (token) => computeHMAC(signerLinkPepper, token),
}, { seed: 20261216, now: new Date() });
// Live mode is on locally: the intake takes only live pages, so the
// prototype loop runs in live mode (link delivery; nothing is mailed).
await insertGeneratedRow(context.sql, platformSettingsTable, generatePlatformSettings({ liveModeEnabled: true }, createRng(1)));
const world = await scenarioDeveloperAccount(context);
await client.end();

// For the e2e smoke test: the test and live keys, so it can create a
// request through the local API. tmp/ is gitignored; the keys are
// synthetic and local only.
// A manual run's key goes to its own file, so the e2e key stays.
await mkdir('tmp', { recursive: true });
await writeFile(databaseName === LOCAL_DATABASE_NAME ? 'tmp/local-seed.json' : 'tmp/manual-seed.json', `${JSON.stringify({ testKey: world.testKey.raw, liveKey: world.liveKey.raw }, null, 2)}\n`);

console.log(`Seeded the developer account ${world.accountID} (synthetic data, local only).`);
console.log(`  Test API key:      ${world.testKey.raw}`);
console.log(`  Live API key:      ${world.liveKey.raw} (local only; link delivery mails nothing)`);
console.log(`  Webhook endpoint:  ${world.endpoint.endpointID}, secret ${world.endpoint.secret}`);
for (const request of world.requests) {
  console.log(`  Request ${request.requestID}${request.signerToken === null ? '' : `  signer page /signer/${request.signerLinkID ?? ''}#token=${request.signerToken}, PDF token ${request.pdfToken ?? ''}`}`);
}
