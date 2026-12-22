// The vault's routes, reached only through a service binding (its Wrangler
// config has no route and workers_dev off). Each route is one VaultClient
// method in vault-contract.ts.
import { Hono } from 'hono';
import { z } from 'zod';
import { createAppError } from '@/errors/app-error';
import { respondToError, validateRequest } from '@/http/http-contract';
import {
  accountIndexKeySchema, fieldMapSchema, indexLabelSchema, sealingContextSchema, sealingSubjectSchema, readDocumentContextHeader, vaultSubjectSchema,
  receiptSignRequestSchema, totpCheckSchema, VAULT_CONTEXT_HEADER, webhookSignatureRequestSchema,
} from '@/vault/vault-contract';
import { signReceipt } from '@/vault/sign-receipt';
import {
  computeIndexHMACs, createAccountIndexKey, createDataKey, createOpenTransform, createSealTransform, issueTOTPSecret, issueWebhookSecret,
  openFields, sealFields, signWebhook, verifyTOTP, type VaultKeys,
} from '@/vault/vault-crypto';

const fieldsRequestSchema = z.object({ context: sealingContextSchema, fields: fieldMapSchema });
const indexRequestSchema = z.object({ account: accountIndexKeySchema, labels: z.array(indexLabelSchema).max(64) });
const acrossAccountsRequestSchema = z.object({ accounts: z.array(accountIndexKeySchema).max(200), label: indexLabelSchema });
const contextHeaderSchema = z.object({ [VAULT_CONTEXT_HEADER]: z.string().max(8192) });

// Opens the first chunk before answering, so a wrong subject or key is an
// error status rather than a stream that fails after a 200.
async function respondWithStream(stream: ReadableStream<Uint8Array>): Promise<Response> {
  const reader = stream.getReader();
  const first = await reader.read();
  const body = new ReadableStream<Uint8Array>({
    start: (controller) => {
      if (first.done) controller.close();
      else controller.enqueue(first.value);
    },
    pull: async (controller) => {
      const next = await reader.read();
      if (next.done) controller.close();
      else controller.enqueue(next.value);
    },
    cancel: async (reason) => reader.cancel(reason),
  });
  return new Response(body, { headers: { 'content-type': 'application/octet-stream' } });
}

function requireBody(request: Request): ReadableStream<Uint8Array> {
  if (request.body === null) throw createAppError('ERR_INVALID_REQUEST');
  return request.body;
}

export function createVaultApp(options: { readonly resolveKeys: () => Promise<VaultKeys> }) {
  const app = new Hono();
  app.onError((error, c) => respondToError(error, c));
  app.notFound((c) => c.json({ error: 'ERR_NOT_FOUND' }, 404));

  app.post('/data-keys', validateRequest('json', vaultSubjectSchema), async (c) =>
    c.json(await createDataKey(await options.resolveKeys(), c.req.valid('json'))));

  app.post('/documents/seal', validateRequest('header', contextHeaderSchema), async (c) => {
    const transform = await createSealTransform(await options.resolveKeys(), readDocumentContextHeader(c.req.valid('header')[VAULT_CONTEXT_HEADER]));
    return respondWithStream(requireBody(c.req.raw).pipeThrough(transform));
  });

  app.post('/documents/open', validateRequest('header', contextHeaderSchema), async (c) => {
    const transform = await createOpenTransform(await options.resolveKeys(), readDocumentContextHeader(c.req.valid('header')[VAULT_CONTEXT_HEADER]));
    return respondWithStream(requireBody(c.req.raw).pipeThrough(transform));
  });

  app.post('/fields/seal', validateRequest('json', fieldsRequestSchema), async (c) => {
    const { context, fields } = c.req.valid('json');
    return c.json({ fields: await sealFields(await options.resolveKeys(), context, fields) });
  });

  app.post('/fields/open', validateRequest('json', fieldsRequestSchema), async (c) => {
    const { context, fields } = c.req.valid('json');
    return c.json({ fields: await openFields(await options.resolveKeys(), context, fields) });
  });

  app.post('/account-index-keys', validateRequest('json', z.object({ accountID: z.string().min(1) })), async (c) =>
    c.json(await createAccountIndexKey(await options.resolveKeys(), c.req.valid('json').accountID)));

  app.post('/index-hmacs', validateRequest('json', indexRequestSchema), async (c) => {
    const { account, labels } = c.req.valid('json');
    return c.json({ hmacs: await computeIndexHMACs(await options.resolveKeys(), account, labels) });
  });

  app.post('/index-hmacs/accounts', validateRequest('json', acrossAccountsRequestSchema), async (c) => {
    const { accounts, label } = c.req.valid('json');
    const keys = await options.resolveKeys();
    const hmacs: string[] = [];
    for (const account of accounts) hmacs.push(...await computeIndexHMACs(keys, account, [label]));
    return c.json({ hmacs });
  });

  app.post('/webhook-secrets', validateRequest('json', sealingSubjectSchema), async (c) =>
    c.json(await issueWebhookSecret(await options.resolveKeys(), c.req.valid('json'))));

  app.post('/webhook-signatures', validateRequest('json', webhookSignatureRequestSchema), async (c) =>
    c.json({ signature: await signWebhook(await options.resolveKeys(), c.req.valid('json')) }));

  app.post('/totp-secrets', validateRequest('json', z.object({ userID: z.string().min(1) })), async (c) =>
    c.json(await issueTOTPSecret(await options.resolveKeys(), c.req.valid('json').userID)));

  app.post('/totp-checks', validateRequest('json', totpCheckSchema), async (c) =>
    c.json({ step: await verifyTOTP(await options.resolveKeys(), c.req.valid('json')) }));

  app.post('/receipt-signatures', validateRequest('json', receiptSignRequestSchema), async (c) =>
    c.json({ jws: await signReceipt((await options.resolveKeys()).receiptKeys, c.req.valid('json')) }));

  return app;
}
