// The vault Worker: no route, workers_dev off, reached only by service
// binding (workers/vault/wrangler.jsonc). It alone holds the KEKs.
import { readRequiredSecret, readWorkerEnv } from '@/env/env-contract';
import { createVaultApp } from '@/vault/create-vault-app';
import { importAESKey, type VaultKeys } from '@/vault/vault-crypto';

async function readVaultKeys(raw: unknown): Promise<VaultKeys> {
  const env = readWorkerEnv(raw);
  return {
    documentKEK: await importAESKey(readRequiredSecret(env['DOCUMENT_KEK'])),
    accountKeyKEK: await importAESKey(readRequiredSecret(env['ACCOUNT_KEY_KEK'])),
    webhookSecretKEK: await importAESKey(readRequiredSecret(env['WEBHOOK_SECRET_KEK'])),
    accountSecretKEK: await importAESKey(readRequiredSecret(env['ACCOUNT_SECRET_KEK'])),
  };
}

// Rule 5 waiver: Workers require a default export.
export default {
  fetch: async (request: Request, env: unknown): Promise<Response> =>
    createVaultApp({ resolveKeys: async () => readVaultKeys(env) }).fetch(request),
};
