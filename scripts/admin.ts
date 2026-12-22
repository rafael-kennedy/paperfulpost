// pnpm admin: the dev admin command. Runs only
// against the local database, connected as pfp_admin_dev_login, so every
// write goes through the admin_ functions and their audit triggers.
//
//   pnpm admin account:create <name>
//   pnpm admin key:create <account_id> [name]
//   pnpm admin key:revoke <key_id>
//   pnpm admin origin:add <account_id> <test|live> <origin>
//   pnpm admin origin:remove <account_id> <test|live> <origin>
//   pnpm admin support:set <account_id> <mailto:...|https://...|none>
import pg from 'pg';
import { API_KEY_PREFIXES, MODES, parseEmbedOrigin, parseSupportContact, type Mode } from '@/accounts/accounts-shared';
import { computeHMAC, createPublicID, generateRandomToken } from '@/crypto/crypto-contract';
import { createVaultApp } from '@/vault/create-vault-app';
import { createVaultClient } from '@/vault/vault-contract';
import { importAESKey } from '@/vault/vault-crypto';
import { LOCAL_DATABASE_NAME, readDevVars, readSuperuserURL } from './open-local-database.ts';

function fail(message: string): never {
  console.error(message);
  process.exit(1);
}

function readMode(raw: string | undefined): Mode {
  const mode = MODES.find((candidate) => candidate === raw);
  return mode ?? fail('Mode must be test or live.');
}

function argument(index: number, name: string): string {
  return process.argv[index + 2] ?? fail(`Missing ${name}. See the usage at the top of scripts/admin.ts.`);
}

// readSuperuserURL refuses any non-local host; the admin login replaces
// the superuser's credentials.
const url = new URL(readSuperuserURL(LOCAL_DATABASE_NAME));
url.username = 'pfp_admin_dev_login';
url.password = 'local';
const client = new pg.Client({ connectionString: url.toString() });

async function call(text: string, params: readonly unknown[]): Promise<Record<string, unknown> | undefined> {
  const result = await client.query<Record<string, unknown>>(text, [...params]);
  return result.rows[0];
}

async function createAccount(): Promise<void> {
  const vars = await readDevVars('vault');
  const kek = vars['ACCOUNT_KEY_KEK'] ?? fail('Run pnpm setup:local first.');
  const unused = await importAESKey(kek);
  const vaultApp = createVaultApp({ resolveKeys: async () => ({ documentKEK: unused, accountKeyKEK: unused, webhookSecretKEK: unused, accountSecretKEK: unused, receiptKeys: { live: null, test: null } }) });
  const vault = createVaultClient(async (request) => vaultApp.fetch(request));
  const accountID = createPublicID('acct');
  const { indexKeyWrapped } = await vault.createAccountIndexKey(accountID);
  await call('select admin_create_account($1, $2, $3)', [accountID, argument(1, 'name'), indexKeyWrapped]);
  console.log(`Created account ${accountID}.`);
}

async function createKey(): Promise<void> {
  const pepper = (await readDevVars('api'))['API_KEY_PEPPER'] ?? fail('Run pnpm setup:local first.');
  const raw = `${API_KEY_PREFIXES.test}${generateRandomToken()}`;
  const row = await call('select admin_create_api_key($1, $2, $3, $4, $5) as id', [
    argument(1, 'account_id'), 'test', process.argv[4] ?? 'Admin', await computeHMAC(pepper, raw), raw.slice(-4),
  ]);
  console.log(`Created test key ${String(row?.['id'])}: ${raw}`);
  console.log('It is shown once; only its HMAC is stored.');
}

async function changeOrigin(add: boolean): Promise<void> {
  const mode = readMode(argument(2, 'mode'));
  const origin = parseEmbedOrigin(argument(3, 'origin'), mode) ?? fail('Refused: an origin is https://host[:port], or http://localhost[:port] in test mode only.');
  await call(`select ${add ? 'admin_add_embed_origin' : 'admin_remove_embed_origin'}($1, $2, $3)`, [argument(1, 'account_id'), mode, origin]);
  console.log(`${add ? 'Added' : 'Removed'} ${origin} (${mode}).`);
}

async function setSupportContact(): Promise<void> {
  const raw = argument(2, 'contact');
  const contact = raw === 'none' ? null : parseSupportContact(raw) ?? fail('Refused: a support contact is a mailto: or https:// link.');
  await call('select admin_set_support_contact($1, $2)', [argument(1, 'account_id'), contact]);
  console.log(contact === null ? 'Cleared the support contact.' : `Set the support contact to ${contact}.`);
}

const commands: Record<string, () => Promise<void>> = {
  'account:create': createAccount,
  'key:create': createKey,
  'key:revoke': async () => {
    await call('select admin_revoke_api_key($1)', [argument(1, 'key_id')]);
    console.log('Revoked.');
  },
  'origin:add': async () => changeOrigin(true),
  'origin:remove': async () => changeOrigin(false),
  'support:set': setSupportContact,
};

const command = commands[process.argv[2] ?? ''] ?? fail(`Commands: ${Object.keys(commands).join(', ')}.`);
await client.connect();
try {
  await command();
} catch (error) {
  console.error(error instanceof Error ? error.message : String(error));
  process.exitCode = 1;
} finally {
  await client.end();
}
