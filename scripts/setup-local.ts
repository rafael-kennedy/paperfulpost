// pnpm setup:local: creates the local database with every role, policy and
// function and the baseline settings row, and writes each Worker's
// .dev.vars. Safe to run again: secrets already
// written are kept, so sealed local data stays readable.
import { mkdir } from 'node:fs/promises';
import { applyDatabase } from '@/database/apply-database';
import { encodeBase64URL, generateRandomToken } from '@/crypto/crypto-contract';
import { receiptPrivateKeySchema, toReceiptPublicKey } from '@/receipts/receipts-shared';
import { LOCAL_STAFF_EMAIL } from '@/seed/scenarios/seed-local-staff';
import {
  createClientRunner, openSuperuserClient, readLocalDatabaseName, readDevVars, WORKER_NAMES, writeDevVars, type WorkerName,
} from './open-local-database.ts';

const LOCAL_DATABASE_NAME = readLocalDatabaseName();
const admin = await openSuperuserClient('postgres');
const exists = await admin.query('select 1 from pg_database where datname = $1', [LOCAL_DATABASE_NAME]);
if (exists.rowCount === 0) await admin.query(`create database ${LOCAL_DATABASE_NAME}`);
await admin.end();

const client = await openSuperuserClient(LOCAL_DATABASE_NAME);
const runner = createClientRunner(client);
await applyDatabase(runner, { local: true });
// The local clock stays real and live mode stays off (nothing turns it on yet).
await runner.exec('insert into platform_settings (id, clock_override_allowed, live_mode_enabled) values (1, false, false) on conflict (id) do nothing');
await client.end();

// One value per secret, shared by every Worker that holds it.
const existing: Record<string, string> = {};
for (const worker of WORKER_NAMES) Object.assign(existing, await readDevVars(worker));
const aesKey = (): string => encodeBase64URL(crypto.getRandomValues(new Uint8Array(32)));
const secret = (name: string, make: () => string): string => existing[name] ?? make();
// Local receipt keys, one per mode, as the private JWK the vault reads.
const receiptKey = async (name: string): Promise<string> => {
  const kept = existing[name];
  if (kept !== undefined) return kept;
  const pair = await crypto.subtle.generateKey({ name: 'Ed25519' }, true, ['sign', 'verify']);
  const jwk = receiptPrivateKeySchema.parse(await crypto.subtle.exportKey('jwk', pair.privateKey));
  return JSON.stringify(jwk);
};
const receiptKeyLive = await receiptKey('RECEIPT_KEY_LIVE');
const receiptKeyTest = await receiptKey('RECEIPT_KEY_TEST');
const publicReceiptKeys = JSON.stringify({
  live: [await toReceiptPublicKey('live', receiptPrivateKeySchema.parse(JSON.parse(receiptKeyLive)).x)],
  test: [await toReceiptPublicKey('test', receiptPrivateKeySchema.parse(JSON.parse(receiptKeyTest)).x)],
});
const secrets = {
  API_KEY_PEPPER: secret('API_KEY_PEPPER', () => generateRandomToken()),
  SIGNER_LINK_PEPPER: secret('SIGNER_LINK_PEPPER', () => generateRandomToken()),
  SIGNER_SESSION_KEY: secret('SIGNER_SESSION_KEY', () => generateRandomToken()),
  FILES_LINK_SIGNING_KEY: secret('FILES_LINK_SIGNING_KEY', () => generateRandomToken()),
  PAGE_CODE_PEPPER: secret('PAGE_CODE_PEPPER', () => generateRandomToken()),
  STAFF_FILES_LINK_KEY: secret('STAFF_FILES_LINK_KEY', () => generateRandomToken()),
  DOCUMENT_KEK: secret('DOCUMENT_KEK', aesKey),
  ACCOUNT_KEY_KEK: secret('ACCOUNT_KEY_KEK', aesKey),
  WEBHOOK_SECRET_KEK: secret('WEBHOOK_SECRET_KEK', aesKey),
  ACCOUNT_SECRET_KEK: secret('ACCOUNT_SECRET_KEK', aesKey),
  PASSWORD_PEPPER: secret('PASSWORD_PEPPER', () => generateRandomToken()),
  SESSION_PEPPER: secret('SESSION_PEPPER', () => generateRandomToken()),
  EMAIL_TOKEN_PEPPER: secret('EMAIL_TOKEN_PEPPER', () => generateRandomToken()),
  SIGNUP_LINK_KEY: secret('SIGNUP_LINK_KEY', aesKey),
  STRIPE_WEBHOOK_SECRET_TEST: secret('STRIPE_WEBHOOK_SECRET_TEST', () => `whsec_local_${generateRandomToken()}`),
  STRIPE_WEBHOOK_SECRET_LIVE: secret('STRIPE_WEBHOOK_SECRET_LIVE', () => `whsec_local_${generateRandomToken()}`),
  LOB_WEBHOOK_SECRET_TEST: secret('LOB_WEBHOOK_SECRET_TEST', () => generateRandomToken()),
  LOB_WEBHOOK_SECRET_LIVE: secret('LOB_WEBHOOK_SECRET_LIVE', () => generateRandomToken()),
  RECEIPT_KEY_LIVE: receiptKeyLive,
  RECEIPT_KEY_TEST: receiptKeyTest,
};
const perWorker: Record<WorkerName, (keyof typeof secrets)[]> = {
  api: ['API_KEY_PEPPER', 'SIGNER_LINK_PEPPER', 'SIGNER_SESSION_KEY', 'FILES_LINK_SIGNING_KEY', 'PAGE_CODE_PEPPER', 'SESSION_PEPPER',
    'STRIPE_WEBHOOK_SECRET_TEST', 'STRIPE_WEBHOOK_SECRET_LIVE', 'LOB_WEBHOOK_SECRET_TEST', 'LOB_WEBHOOK_SECRET_LIVE'],
  vault: ['DOCUMENT_KEK', 'ACCOUNT_KEY_KEK', 'WEBHOOK_SECRET_KEK', 'ACCOUNT_SECRET_KEK', 'RECEIPT_KEY_LIVE', 'RECEIPT_KEY_TEST'],
  files: ['SIGNER_LINK_PEPPER', 'FILES_LINK_SIGNING_KEY', 'STAFF_FILES_LINK_KEY'],
  webhooks: [],
  staff: ['PAGE_CODE_PEPPER', 'STAFF_FILES_LINK_KEY', 'API_KEY_PEPPER'],
  auth: ['PASSWORD_PEPPER', 'SESSION_PEPPER', 'EMAIL_TOKEN_PEPPER', 'SIGNUP_LINK_KEY', 'API_KEY_PEPPER'],
  deadlines: [],
};
// Local webhooks go to pnpm webhooks:receive (scripts/webhook-receiver.ts),
// whatever URL an endpoint names, and local email goes to its mailbox, so
// nothing leaves the machine. The
// staff Worker signs every local request in as the seeded staff member
// instead of checking an Access JWT. MAIL_FROM_ADDRESS is a synthetic PO
// box, so a local cover sheet prints a return address in either mode.
const LOCAL_MAIL_FROM = JSON.stringify({ name: 'Local Returns', line1: 'PO Box 1', city: 'Testville', state: 'KY', postal_code: '40403' });
const extra: Record<WorkerName, Record<string, string>> = {
  api: { DEV_MAILBOX_ORIGIN: 'http://localhost:8790', OPERATOR_ALERT_EMAIL: 'operator@example.com', RECEIPT_PUBLIC_KEYS: publicReceiptKeys, MAIL_FROM_ADDRESS: LOCAL_MAIL_FROM }, vault: {}, files: {}, webhooks: { DEV_WEBHOOK_RECEIVER_ORIGIN: 'http://localhost:8790', DEV_MAILBOX_ORIGIN: 'http://localhost:8790', OPERATOR_ALERT_EMAIL: 'operator@example.com' },
  staff: { DEV_STAFF_EMAIL: LOCAL_STAFF_EMAIL, DEV_MAILBOX_ORIGIN: 'http://localhost:8790', OPERATOR_ALERT_EMAIL: 'operator@example.com' },
  auth: { DEV_MAILBOX_ORIGIN: 'http://localhost:8790', OPERATOR_ALERT_EMAIL: 'operator@example.com' },
  deadlines: { DEV_MAILBOX_ORIGIN: 'http://localhost:8790', OPERATOR_ALERT_EMAIL: 'operator@example.com' },
};
for (const worker of WORKER_NAMES) {
  await mkdir(new URL(`../workers/${worker}/`, import.meta.url), { recursive: true });
  await writeDevVars(worker, { APP_ENV: 'local', ...extra[worker], ...Object.fromEntries(perWorker[worker].map((name) => [name, secrets[name]])) });
}
console.log(`Local database "${LOCAL_DATABASE_NAME}" is ready and .dev.vars files are written. Next: pnpm db:seed.`);
