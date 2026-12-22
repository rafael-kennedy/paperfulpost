// Node-only. Puts the production secrets, deciding per secret name across
// every Worker that needs it, never per Worker:
// - held by every Worker that needs it: nothing;
// - held by none: a generated value is made once, shown once for the
//   owner's password manager, and put on every Worker that needs it; a
//   vendor's value is pasted (hidden) and put the same way; blank skips it;
// - held by some and missing on others: never generated, since a fresh
//   value would split the secret; the owner pastes the escrowed value and
//   it is put only where it is missing; blank stops the run.
// An existing value is never read back, regenerated or overwritten.
import { readFile, writeFile } from 'node:fs/promises';
import { z } from 'zod';
import { generateRandomToken } from '@/crypto/crypto-contract';
import { receiptKeySetsSchema, receiptPrivateKeySchema, toReceiptPublicKey } from '@/receipts/receipts-shared';
import type { Printer } from './production-database.ts';
import { stopScript, type Asker, type CommandRunner } from './production-terminal.ts';

type SecretSource =
  // Random 32 bytes, base64url: peppers, link keys and AES KEKs alike.
  | 'generated'
  // An Ed25519 private JWK; its public half goes to the committed key set.
  | 'receipt_key'
  // Pasted from a vendor's dashboard, hidden.
  | 'vendor'
  // Typed by the owner (an address, not a credential).
  | 'operator';

type ProductionSecret = {
  readonly name: string;
  readonly workers: readonly string[];
  readonly source: SecretSource;
  readonly escrow: string;
  readonly check?: (value: string) => boolean;
};

const GENERATED_VALUE = /^[A-Za-z0-9_-]{43}$/u;
const matches = (pattern: RegExp) => (value: string) => pattern.test(value);

// Every secret a deployed Worker reads, by the Worker folders that read it.
export const PRODUCTION_SECRETS: readonly ProductionSecret[] = [
  { name: 'DOCUMENT_KEK', workers: ['vault'], source: 'generated', escrow: 'Required: losing it loses every stored document.' },
  { name: 'ACCOUNT_KEY_KEK', workers: ['vault'], source: 'generated', escrow: 'Required: losing it loses every account HMAC key.' },
  { name: 'ACCOUNT_SECRET_KEK', workers: ['vault'], source: 'generated', escrow: 'Required: losing it loses every MFA secret.' },
  { name: 'WEBHOOK_SECRET_KEK', workers: ['vault'], source: 'generated', escrow: 'Required: losing it loses every endpoint signing secret.' },
  { name: 'RECEIPT_KEY_LIVE', workers: ['vault'], source: 'receipt_key', escrow: 'Required: live receipts are signed with it.' },
  { name: 'RECEIPT_KEY_TEST', workers: ['vault'], source: 'receipt_key', escrow: 'Required: test receipts are signed with it.' },
  { name: 'PAGE_CODE_PEPPER', workers: ['api', 'staff'], source: 'generated', escrow: 'Required: losing it orphans every page in the mail.' },
  { name: 'API_KEY_PEPPER', workers: ['api', 'auth', 'staff'], source: 'generated', escrow: 'Recommended: losing it forces every API key to be reissued.' },
  { name: 'SIGNER_LINK_PEPPER', workers: ['api', 'files'], source: 'generated', escrow: 'Recommended: losing it forces signer links to be reissued.' },
  { name: 'SIGNER_SESSION_KEY', workers: ['api'], source: 'generated', escrow: 'Recommended: losing it signs every signer out.' },
  { name: 'FILES_LINK_SIGNING_KEY', workers: ['api', 'files'], source: 'generated', escrow: 'Needed only to add a Worker that holds it; rotate freely.' },
  { name: 'STAFF_FILES_LINK_KEY', workers: ['staff', 'files'], source: 'generated', escrow: 'Needed only to add a Worker that holds it; rotate freely.' },
  { name: 'SESSION_PEPPER', workers: ['api', 'auth'], source: 'generated', escrow: 'Recommended: losing it signs every dashboard user out.' },
  { name: 'PASSWORD_PEPPER', workers: ['auth'], source: 'generated', escrow: 'Required: losing it makes every password unusable.' },
  { name: 'EMAIL_TOKEN_PEPPER', workers: ['auth'], source: 'generated', escrow: 'Not needed: losing it voids only email links not yet used.' },
  { name: 'SIGNUP_LINK_KEY', workers: ['auth'], source: 'generated', escrow: 'Not needed: losing it voids only sign up links not yet used.' },
  { name: 'TURNSTILE_SECRET_KEY', workers: ['auth'], source: 'vendor', escrow: 'Kept by Cloudflare Turnstile.', check: matches(/^0x[\w-]+$/u) },
  { name: 'STRIPE_SECRET_KEY_TEST', workers: ['api'], source: 'vendor', escrow: 'Kept by Stripe.', check: matches(/^(sk|rk)_test_\w+$/u) },
  { name: 'STRIPE_SECRET_KEY_LIVE', workers: ['api'], source: 'vendor', escrow: 'Kept by Stripe.', check: matches(/^(sk|rk)_live_\w+$/u) },
  { name: 'STRIPE_WEBHOOK_SECRET_TEST', workers: ['api'], source: 'vendor', escrow: 'Kept by Stripe.', check: matches(/^whsec_\w+$/u) },
  { name: 'STRIPE_WEBHOOK_SECRET_LIVE', workers: ['api'], source: 'vendor', escrow: 'Kept by Stripe.', check: matches(/^whsec_\w+$/u) },
  { name: 'LOB_API_KEY_TEST', workers: ['api'], source: 'vendor', escrow: 'Kept by Lob.', check: matches(/^test_\w+$/u) },
  { name: 'LOB_API_KEY_LIVE', workers: ['api'], source: 'vendor', escrow: 'Kept by Lob.', check: matches(/^live_\w+$/u) },
  { name: 'LOB_WEBHOOK_SECRET_TEST', workers: ['api'], source: 'vendor', escrow: 'Kept by Lob.' },
  { name: 'LOB_WEBHOOK_SECRET_LIVE', workers: ['api'], source: 'vendor', escrow: 'Kept by Lob.' },
  // All blank until USPS has given us a Mailer ID: no barcode and no pull.
  { name: 'USPS_MAILER_ID', workers: ['api'], source: 'operator', escrow: 'Not a credential.', check: matches(/^(\d{6}|\d{9})$/u) },
  { name: 'USPS_SERVICE_TYPE_ID', workers: ['api'], source: 'operator', escrow: 'Not a credential.', check: matches(/^\d{3}$/u) },
  { name: 'USPS_ROUTING_CODE', workers: ['api'], source: 'operator', escrow: 'Not a credential.', check: matches(/^(\d{5}|\d{9}|\d{11})$/u) },
  { name: 'IV_MTR_CREDENTIALS', workers: ['deadlines'], source: 'vendor', escrow: 'Kept by USPS. One line: {"username":"...","password":"..."}', check: matches(/^\{.+\}$/u) },
  {
    name: 'OPERATOR_ALERT_EMAIL', workers: ['api', 'auth', 'webhooks', 'deadlines', 'staff'], source: 'operator', escrow: 'Not a credential.',
    check: (value) => z.email().safeParse(value).success,
  },
];

export type SecretsDeps = {
  readonly run: CommandRunner;
  readonly ask: Asker;
  readonly print: Printer;
  readonly repoRoot: URL;
};

const secretListSchema = z.array(z.object({ name: z.string() }));

// Cloudflare's "script not found" (10007): a Worker never deployed holds
// nothing yet. Any other failure stops the run, since reading it as empty
// would put fresh values over the real ones.
const NOT_DEPLOYED = /\b10007\b|script_not_found/u;

function wranglerArgs(folder: string, ...command: string[]): string[] {
  return ['exec', 'wrangler', ...command, '--env', 'production', '--config', `workers/${folder}/wrangler.jsonc`];
}

async function listHeldNames(deps: SecretsDeps, folder: string): Promise<Set<string>> {
  const answer = await deps.run('pnpm', wranglerArgs(folder, 'secret', 'list', '--format', 'json'), { cwd: deps.repoRoot.pathname });
  if (answer.code !== 0 && NOT_DEPLOYED.test(answer.stdout + answer.stderr)) return new Set();
  if (answer.code !== 0) return stopScript(`Listing the ${folder} Worker's secrets failed; nothing was put.\n${answer.stderr.trim()}`);
  const list = secretListSchema.safeParse(JSON.parse(answer.stdout.slice(answer.stdout.indexOf('['))));
  return list.success ? new Set(list.data.map((entry) => entry.name)) : stopScript(`The ${folder} Worker's secret list was not readable; nothing was put.`);
}

async function putSecret(deps: SecretsDeps, { name, folders, value }: { name: string; folders: readonly string[]; value: string }): Promise<void> {
  for (const folder of folders) {
    const answer = await deps.run('pnpm', wranglerArgs(folder, 'secret', 'put', name), { cwd: deps.repoRoot.pathname, input: value });
    if (answer.code !== 0) stopScript(`Putting ${name} on the ${folder} Worker failed.\n${answer.stderr.trim()}`);
    deps.print(`Put ${name} on ${folder}.`);
  }
}

// Asks until the answer passes the check or is blank.
async function askChecked(deps: SecretsDeps, question: { text: string; hidden: boolean }, check: ((value: string) => boolean) | undefined): Promise<string> {
  for (;;) {
    const answer = await deps.ask(question);
    if (answer === '' || check === undefined || check(answer)) return answer;
    deps.print('That does not look right; paste it again, or leave it blank.');
  }
}

async function showOnce(deps: SecretsDeps, secret: ProductionSecret, value: string): Promise<void> {
  deps.print(`\n${secret.name} (escrow: ${secret.escrow})\nSave it in your password manager now. It is shown once:\n\n  ${value}\n`);
  const saved = await deps.ask({ text: `Type "saved" once ${secret.name} is in your password manager: `, hidden: false });
  if (saved !== 'saved') stopScript(`Stopped before putting ${secret.name}; nothing was put for it. Run again for a new value.`);
}

// A new receipt key pair. The private JWK goes on the vault; the public
// half joins the committed key set, which keeps earlier keys so older
// receipts still verify.
async function makeReceiptKey(deps: SecretsDeps, secret: ProductionSecret): Promise<{ readonly value: string; readonly publish: () => Promise<void> }> {
  const mode = secret.name === 'RECEIPT_KEY_LIVE' ? 'live' : 'test';
  const pair = await crypto.subtle.generateKey({ name: 'Ed25519' }, true, ['sign', 'verify']);
  const jwk = receiptPrivateKeySchema.parse(await crypto.subtle.exportKey('jwk', pair.privateKey));
  const file = new URL('src/receipts/receipt-public-keys.json', deps.repoRoot);
  const publish = async () => {
    const sets = receiptKeySetsSchema.parse(JSON.parse(await readFile(file, 'utf8')));
    const updated = receiptKeySetsSchema.parse({ ...sets, [mode]: [...sets[mode], await toReceiptPublicKey(mode, jwk.x)] });
    await writeFile(file, `${JSON.stringify(updated, null, 2)}\n`);
    deps.print(`Added the ${mode} public key to src/receipts/receipt-public-keys.json; commit it through an agent.`);
  };
  return { value: JSON.stringify(jwk), publish };
}

// A name no Worker holds yet.
async function putNewSecret(deps: SecretsDeps, secret: ProductionSecret): Promise<void> {
  switch (secret.source) {
    case 'generated': {
      const value = generateRandomToken();
      await showOnce(deps, secret, value);
      await putSecret(deps, { name: secret.name, folders: secret.workers, value });
      return;
    }
    case 'receipt_key': {
      const key = await makeReceiptKey(deps, secret);
      await showOnce(deps, secret, key.value);
      await putSecret(deps, { name: secret.name, folders: secret.workers, value: key.value });
      await key.publish();
      return;
    }
    case 'vendor':
    case 'operator': {
      const hidden = secret.source === 'vendor';
      const value = await askChecked(deps, { text: `${secret.name} for ${secret.workers.join(', ')} (blank to skip until the next run): `, hidden }, secret.check);
      if (value === '') {
        deps.print(`Skipped ${secret.name}.`);
        return;
      }
      await putSecret(deps, { name: secret.name, folders: secret.workers, value });
    }
  }
}

// A name some Workers hold and others lack: only the escrowed value will do.
async function putEscrowedSecret(deps: SecretsDeps, secret: ProductionSecret, held: { holders: readonly string[]; missing: readonly string[] }): Promise<void> {
  const check = secret.source === 'generated' ? matches(GENERATED_VALUE) : secret.check;
  const text = `${secret.name} is on ${held.holders.join(', ')} but missing on ${held.missing.join(', ')}. Paste the value from your password manager: `;
  const value = await askChecked(deps, { text, hidden: secret.source !== 'operator' }, check);
  if (value === '') stopScript(`Stopped: ${secret.name} is missing on ${held.missing.join(', ')}, and a new value would split it from ${held.holders.join(', ')}.`);
  await putSecret(deps, { name: secret.name, folders: held.missing, value });
}

export async function putProductionSecrets(deps: SecretsDeps, secrets: readonly ProductionSecret[] = PRODUCTION_SECRETS): Promise<void> {
  const folders = [...new Set(secrets.flatMap((secret) => secret.workers))];
  const heldBy = new Map<string, Set<string>>();
  for (const folder of folders) heldBy.set(folder, await listHeldNames(deps, folder));
  for (const secret of secrets) {
    const holders = secret.workers.filter((folder) => heldBy.get(folder)?.has(secret.name) === true);
    const missing = secret.workers.filter((folder) => !holders.includes(folder));
    if (missing.length === 0) continue;
    if (holders.length === 0) await putNewSecret(deps, secret);
    else await putEscrowedSecret(deps, secret, { holders, missing });
  }
  deps.print('Secrets are done. Run again whenever a vendor secret arrives or a new Worker deploys.');
}
