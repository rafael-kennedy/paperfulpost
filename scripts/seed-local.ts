// pnpm db:seed: wipes the local database's data and seeds the developer
// account scenario, sealing with the local vault keys and hashing with the
// local peppers from .dev.vars. Local only: refuses any other server.
import { computeHMAC } from '@/crypto/crypto-contract';
import { createScenarioContext } from '@/seed/scenarios/scenario-builders';
import { scenarioDeveloperAccount } from '@/seed/scenarios/scenario-developer-account';
import { createVaultApp } from '@/vault/create-vault-app';
import { createVaultClient } from '@/vault/vault-contract';
import { importAESKey } from '@/vault/vault-crypto';
import { createClientRunner, LOCAL_DATABASE_NAME, openSuperuserClient, readDevVars } from './open-local-database.ts';

const apiVars = await readDevVars('api');
const vaultVars = await readDevVars('vault');
const required = [apiVars['API_KEY_PEPPER'], apiVars['SIGNER_LINK_PEPPER'], vaultVars['DOCUMENT_KEK'], vaultVars['ACCOUNT_KEY_KEK'], vaultVars['WEBHOOK_SECRET_KEK']];
const [apiKeyPepper, signerLinkPepper, documentKEK, accountKeyKEK, webhookSecretKEK] = required;
if (apiKeyPepper === undefined || signerLinkPepper === undefined || documentKEK === undefined || accountKeyKEK === undefined || webhookSecretKEK === undefined) {
  console.error('Run pnpm setup:local first.');
  process.exit(1);
}

const keys = { documentKEK: await importAESKey(documentKEK), accountKeyKEK: await importAESKey(accountKeyKEK), webhookSecretKEK: await importAESKey(webhookSecretKEK) };
const vaultApp = createVaultApp({ resolveKeys: async () => keys });

const client = await openSuperuserClient(LOCAL_DATABASE_NAME);
const runner = createClientRunner(client);
const tables = await runner.query<{ name: string }>(`
  select format('%I.%I', schemaname, tablename) as name from pg_tables
  where schemaname = 'public' and tablename not in ('__migrations')`);
await runner.exec(`truncate ${tables.map((table) => table.name).join(', ')} restart identity cascade`);
await runner.exec('insert into platform_settings (id, clock_override_allowed, live_mode_enabled) values (1, false, false)');

const context = createScenarioContext(async (text, params = []) => (await client.query(text, params)).rows, {
  vault: createVaultClient(async (request) => vaultApp.fetch(request)),
  hashAPIKey: async (raw) => computeHMAC(apiKeyPepper, raw),
  hashLinkToken: async (token) => computeHMAC(signerLinkPepper, token),
}, { seed: 20261216, now: new Date() });
const world = await scenarioDeveloperAccount(context);
await client.end();

console.log(`Seeded the developer account ${world.accountID} (synthetic data, local only).`);
console.log(`  Test API key:      ${world.testKey.raw}`);
console.log(`  Webhook endpoint:  ${world.endpoint.endpointID}, secret ${world.endpoint.secret}`);
for (const request of world.requests) {
  console.log(`  Request ${request.requestID}${request.signerToken === null ? '' : `  signer token ${request.signerToken}, PDF token ${request.pdfToken ?? ''}`}`);
}
