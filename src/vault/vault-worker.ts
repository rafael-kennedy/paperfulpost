// The vault Worker: no route, workers_dev off, reached only by service
// binding (workers/vault/wrangler.jsonc). It alone holds the KEKs and the
// receipt signing keys.
import type { Mode } from '@/accounts/accounts-shared';
import { createAppError } from '@/errors/app-error';
import { readOptionalSecret, readRequiredSecret, readWorkerEnv } from '@/env/env-contract';
import { receiptPrivateKeySchema } from '@/receipts/receipts-shared';
import { createVaultApp } from '@/vault/create-vault-app';
import { importReceiptSigningKey, type ReceiptSigningKey } from '@/vault/sign-receipt';
import { importAESKey, type VaultKeys } from '@/vault/vault-crypto';

// RECEIPT_KEY_LIVE and RECEIPT_KEY_TEST hold a private JWK. An unset one
// refuses that mode's receipts; a malformed one fails every call.
async function readReceiptKey(mode: Mode, raw: unknown): Promise<ReceiptSigningKey | null> {
  const secret = readOptionalSecret(raw);
  if (secret === null) return null;
  let parsed: unknown;
  try {
    parsed = JSON.parse(secret);
  } catch (error) {
    throw createAppError('ERR_CONFIG_INVALID', error);
  }
  const jwk = receiptPrivateKeySchema.safeParse(parsed);
  if (!jwk.success) throw createAppError('ERR_CONFIG_INVALID');
  return importReceiptSigningKey(mode, jwk.data);
}

async function readVaultKeys(raw: unknown): Promise<VaultKeys> {
  const env = readWorkerEnv(raw);
  return {
    documentKEK: await importAESKey(readRequiredSecret(env['DOCUMENT_KEK'])),
    accountKeyKEK: await importAESKey(readRequiredSecret(env['ACCOUNT_KEY_KEK'])),
    webhookSecretKEK: await importAESKey(readRequiredSecret(env['WEBHOOK_SECRET_KEK'])),
    accountSecretKEK: await importAESKey(readRequiredSecret(env['ACCOUNT_SECRET_KEK'])),
    receiptKeys: { live: await readReceiptKey('live', env['RECEIPT_KEY_LIVE']), test: await readReceiptKey('test', env['RECEIPT_KEY_TEST']) },
  };
}

// Rule 5 waiver: Workers require a default export.
export default {
  fetch: async (request: Request, env: unknown): Promise<Response> =>
    createVaultApp({ resolveKeys: async () => readVaultKeys(env) }).fetch(request),
};
