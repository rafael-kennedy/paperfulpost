// pnpm admin: the admin command. By default it runs only against the
// local database, connected as pfp_admin_dev_login. With --production it
// connects with PFP_ADMIN_URL (the pfp_admin login, from Rafael's shell)
// and refuses account:create and key:create, which need the vault's KEK
// or the API key pepper: production accounts and keys come from sign up
// or the staff console's "Create test account". No command ever asks for a
// KEK or a pepper in production. Every write goes through the admin_
// functions and their audit.
//
//   pnpm admin account:create <name>                  (local only)
//   pnpm admin key:create <account_id> [name]         (local only)
//   pnpm admin key:revoke <key_id>
//   pnpm admin origin:add <account_id> <test|live> <origin>
//   pnpm admin origin:remove <account_id> <test|live> <origin>
//   pnpm admin support:set <account_id> <mailto:...|https://...|none>
//   pnpm admin feature:set <account_id> <traceability|email_delivery> <on|off>
//   pnpm admin ledger:adjust <account_id> <test|live> <cents> <billing_error|goodwill|processor_fee|other>
//   pnpm admin task:redrive <send_letter|close_account> <request_id|account_id>
//   pnpm admin tasks:sweep
//
// ledger:adjust (when it reaches a closed account), task:redrive and
// tasks:sweep with --production also need CLOUDFLARE_ACCOUNT_ID and
// PFP_CLOUDFLARE_API_TOKEN, to open the task sweep
// (docs/runbooks/task-outbox.md).
//
// Add --production anywhere to run against production.
import pg from 'pg';
import { API_KEY_PREFIXES, MODES, parseEmbedOrigin, parseSupportContact, type Mode } from '@/accounts/accounts-shared';
import { ACCOUNT_FEATURES, ADJUSTMENT_REASON_CODES } from '@/admin/admin-shared';
import { computeHMAC, createPublicID, generateRandomToken } from '@/crypto/crypto-contract';
import { createVaultApp } from '@/vault/create-vault-app';
import { createVaultClient } from '@/vault/vault-contract';
import { importAESKey } from '@/vault/vault-crypto';
import { LOCAL_DATABASE_NAME, readDevVars, readSuperuserURL } from './open-local-database.ts';
import { openTaskSweep } from './open-task-sweep.ts';
import { readOwnerCloudflare } from './production-owner-deps.ts';
import { refuseOutsideOwnerMachine } from './production-terminal.ts';

function fail(message: string): never {
  console.error(message);
  process.exit(1);
}

function readMode(raw: string | undefined): Mode {
  const mode = MODES.find((candidate) => candidate === raw);
  return mode ?? fail('Mode must be test or live.');
}

const PRODUCTION_FLAG = '--production';
const production = process.argv.includes(PRODUCTION_FLAG);
if (production) refuseOutsideOwnerMachine('pnpm admin --production');
const args = process.argv.slice(2).filter((arg) => arg !== PRODUCTION_FLAG);

function argument(index: number, name: string): string {
  return args[index] ?? fail(`Missing ${name}. See the usage at the top of scripts/admin.ts.`);
}

function readChoice<T extends string>(raw: string, choices: readonly T[], name: string): T {
  return choices.find((choice) => choice === raw) ?? fail(`${name} must be one of ${choices.join(', ')}.`);
}

// Production: the pfp_admin login's URL from the shell, never a file.
// Local: readSuperuserURL refuses any non-local host, and the admin login
// replaces the superuser's credentials.
function readConnectionString(): string {
  if (production) {
    const raw = process.env['PFP_ADMIN_URL'] ?? fail('Set PFP_ADMIN_URL (the pfp_admin login) in this shell to run with --production.');
    const url = URL.parse(raw) ?? fail('PFP_ADMIN_URL is not a URL.');
    if (url.protocol !== 'postgres:' && url.protocol !== 'postgresql:') fail('PFP_ADMIN_URL must be a postgres:// URL.');
    return raw;
  }
  const url = new URL(readSuperuserURL(LOCAL_DATABASE_NAME));
  url.username = 'pfp_admin_dev_login';
  url.password = 'local';
  return url.toString();
}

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
    argument(1, 'account_id'), 'test', args[2] ?? 'Admin', await computeHMAC(pepper, raw), raw.slice(-4),
  ]);
  console.log(`Created test key ${String(row?.['id'])}: ${raw}`);
  console.log('It is shown once; only its HMAC is stored.');
}

async function setFeature(): Promise<void> {
  const feature = readChoice(argument(2, 'feature'), ACCOUNT_FEATURES, 'The feature');
  const on = readChoice(argument(3, 'on or off'), ['on', 'off'], 'The setting') === 'on';
  await call('select admin_set_account_feature($1, $2, $3)', [argument(1, 'account_id'), feature, on]);
  console.log(`Turned ${feature} ${on ? 'on' : 'off'}.`);
}

async function adjustLedger(): Promise<void> {
  const mode = readMode(argument(2, 'mode'));
  const cents = Number(argument(3, 'cents'));
  if (!Number.isSafeInteger(cents) || cents === 0) fail('Cents must be a whole number other than 0, negative to take money away.');
  const reason = readChoice(argument(4, 'reason_code'), ADJUSTMENT_REASON_CODES, 'The reason code');
  const row = await call('select * from admin_ledger_adjustment($1, $2, $3, $4)', [argument(1, 'account_id'), mode, cents, reason]);
  console.log(`Wrote ledger entry ${String(row?.['entry_id'])} (${mode}).`);
  const closeTask = row?.['close_task_id'];
  if (typeof closeTask === 'string') {
    console.log(`The account is closed: close_account task ${closeTask} will refund the money.`);
    await openSweep();
  }
}

// No Worker sends a task row this command writes, so in production it
// opens the task sweep (docs/runbooks/task-outbox.md). pnpm dev fires no
// api Worker cron, so locally no sweep sends it.
async function openSweep(): Promise<void> {
  if (!production) {
    console.log('Local: pnpm dev runs no task sweep, so the task is not sent.');
    return;
  }
  await openTaskSweep(await readOwnerCloudflare(), new Date());
  console.log('Opened the task sweep; the task is sent within a minute.');
}

async function redriveTask(): Promise<void> {
  const task = readChoice(argument(1, 'task'), ['send_letter', 'close_account'], 'The task');
  const row = await call('select admin_task_redrive($1, $2) as id', [task, argument(2, 'subject_id')]);
  const taskID = row?.['id'];
  if (typeof taskID !== 'string') fail(`No ${task} task for that subject.`);
  console.log(`Marked task ${taskID} to be sent again.`);
  await openSweep();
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
  'feature:set': setFeature,
  'ledger:adjust': adjustLedger,
  'task:redrive': redriveTask,
  'tasks:sweep': openSweep,
};

// These hold a KEK or a pepper in this process, which production never does.
const LOCAL_ONLY_COMMANDS = new Set(['account:create', 'key:create']);

const name = args[0] ?? '';
const command = commands[name] ?? fail(`Commands: ${Object.keys(commands).join(', ')}.`);
if (production && LOCAL_ONLY_COMMANDS.has(name)) {
  fail(`Refused: ${name} is local only. In production, create accounts and test keys on the staff console's "Create test account", or by sign up.`);
}
const client = new pg.Client({ connectionString: readConnectionString() });
await client.connect();
try {
  await command();
} catch (error) {
  console.error(error instanceof Error ? error.message : String(error));
  process.exitCode = 1;
} finally {
  await client.end();
}
