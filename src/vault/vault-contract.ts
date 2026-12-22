// The one door to the vault Worker. Other
// Workers reach it only through a service binding: it has no route and no
// workers.dev URL. Each method is one call, so a request's fields are
// sealed or opened in a single round trip. What this does not stop: a
// compromised calling Worker can ask the vault to open anything it can
// name. The vault keeps KEKs and data keys out of internet-facing Workers;
// it does not authorize callers.
import { z } from 'zod';
import { createAppError } from '@/errors/app-error';
import { isErrorCode } from '@/errors/errors-shared';
import { MODES, type Mode } from '@/accounts/accounts-shared';
import { readStreamBytes, streamBytes } from '@/bytes/bytes-contract';

// The ciphertext's owner: account, mode and request. A file uploaded before
// its request exists uses its own file ID as the subject. An intake (one
// returned envelope) belongs to no account and no mode until its pages are
// matched, and may hold pages of several: it is sealed as account intake,
// mode none, under its own ID.
const SEALING_MODES = [...MODES, 'none'] as const;
export type SealingSubject = { readonly accountID: string; readonly mode: Mode; readonly subjectID: string };
export type SealingContext = SealingSubject & { readonly dataKeyWrapped: string; readonly keyVersion: number };
// What the vault itself takes: a subject of any of those owners.
export type VaultSubject = { readonly accountID: string; readonly mode: (typeof SEALING_MODES)[number]; readonly subjectID: string };
export type VaultContext = VaultSubject & { readonly dataKeyWrapped: string; readonly keyVersion: number };
// Which stored object a sealed document is: its kind
// and the ID of its row or object key, so two documents sealed under one
// request key cannot be swapped in storage and still open.
// skeleton: the pdf Worker's skeleton bundle of an uploaded file, which
// incremental stamping reads back at create.
// intake_scan: an intake's upload or envelope image, sealed under its
// intake's key.
const DOCUMENT_KINDS = ['original', 'stamped', 'result_scan', 'letter', 'skeleton', 'intake_scan'] as const;
type DocumentRef = { readonly kind: (typeof DOCUMENT_KINDS)[number]; readonly objectID: string };
export type DocumentSealingContext = VaultContext & { readonly document: DocumentRef };
export type AccountIndexKey = { readonly accountID: string; readonly indexKeyWrapped: string; readonly keyVersion: number };

// The label's first element names its use.
export type IndexLabel = readonly ['metadata', string, string] | readonly ['name', string] | readonly ['address', string];

export const sealingSubjectSchema = z.object({ accountID: z.string().min(1), mode: z.enum(MODES), subjectID: z.string().min(1) });
export const vaultSubjectSchema = z.object({ accountID: z.string().min(1), mode: z.enum(SEALING_MODES), subjectID: z.string().min(1) });
export const sealingContextSchema = vaultSubjectSchema.extend({ dataKeyWrapped: z.string().min(1), keyVersion: z.number().int() });
const documentSealingContextSchema = sealingContextSchema.extend({
  document: z.object({ kind: z.enum(DOCUMENT_KINDS), objectID: z.string().min(1).max(256) }),
});
export const accountIndexKeySchema = z.object({ accountID: z.string().min(1), indexKeyWrapped: z.string().min(1), keyVersion: z.number().int() });
export const indexLabelSchema = z.union([
  z.tuple([z.literal('metadata'), z.string(), z.string()]),
  z.tuple([z.literal('name'), z.string()]),
  z.tuple([z.literal('address'), z.string()]),
]);
export const fieldMapSchema = z.record(z.string().min(1).max(64), z.string().max(64 * 1024));

// A delivery body is at most 256 KB, as is the webhook response read.
export const webhookSignatureRequestSchema = z.object({
  endpoint: sealingSubjectSchema,
  secretWrapped: z.string().min(1).max(1024),
  keyVersion: z.number().int(),
  message: z.object({ id: z.string().min(1).max(64), timestamp: z.number().int().nonnegative(), body: z.string().max(256 * 1024) }),
});
type WebhookSignatureRequest = z.infer<typeof webhookSignatureRequestSchema>;

// Document routes carry their context in this header; the body is the
// document stream.
// One TOTP code to check against a user's sealed secret at a time (ISO).
export const totpCheckSchema = z.object({
  userID: z.string().min(1),
  secretSealed: z.string().min(1).max(512),
  keyVersion: z.number().int(),
  code: z.string().regex(/^\d{6}$/u),
  at: z.iso.datetime(),
  lastStep: z.number().int().nullable(),
});
export type TOTPCheck = z.infer<typeof totpCheckSchema>;

// A receipt or addendum payload to sign with the named mode's key. The
// vault refuses one whose livemode disagrees with that mode.
export const receiptSignRequestSchema = z.object({
  mode: z.enum(MODES), kind: z.enum(['receipt', 'addendum']), payload: z.record(z.string(), z.unknown()),
});
export type ReceiptSignRequest = z.infer<typeof receiptSignRequestSchema>;

export const VAULT_CONTEXT_HEADER = 'x-vault-context';

// The sealing context travels as JSON in one header, beside a streamed body.
export function readDocumentContextHeader(text: string): DocumentSealingContext {
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch {
    throw createAppError('ERR_INVALID_REQUEST');
  }
  const parsed = documentSealingContextSchema.safeParse(raw);
  if (!parsed.success) throw createAppError('ERR_INVALID_REQUEST');
  return parsed.data;
}

export type VaultClient = {
  readonly createDataKey: (subject: VaultSubject) => Promise<{ dataKeyWrapped: string; keyVersion: number }>;
  readonly sealDocument: (context: DocumentSealingContext, document: ReadableStream<Uint8Array>) => Promise<ReadableStream<Uint8Array>>;
  // The stream errors if the document was tampered with, truncated or
  // sealed for another subject or object; use its bytes only once it ends
  // cleanly.
  readonly openDocument: (context: DocumentSealingContext, sealed: ReadableStream<Uint8Array>) => Promise<ReadableStream<Uint8Array>>;
  readonly sealFields: (context: VaultContext, fields: Readonly<Record<string, string>>) => Promise<Record<string, string>>;
  readonly openFields: (context: VaultContext, sealed: Readonly<Record<string, string>>) => Promise<Record<string, string>>;
  readonly createAccountIndexKey: (accountID: string) => Promise<{ indexKeyWrapped: string; keyVersion: number }>;
  readonly computeIndexHMACs: (account: AccountIndexKey, labels: readonly IndexLabel[]) => Promise<string[]>;
  // One label's HMAC under each of up to 200 accounts' keys, in order: the
  // unmatched-mail search's one vault call.
  readonly computeIndexHMACAcrossAccounts: (accounts: readonly AccountIndexKey[], label: IndexLabel) => Promise<string[]>;
  readonly issueWebhookSecret: (endpoint: SealingSubject) => Promise<{ secret: string; secretWrapped: string; keyVersion: number }>;
  // The webhook-signature header value for one delivery.
  readonly signWebhook: (request: WebhookSignatureRequest) => Promise<string>;
  // A new TOTP secret: shown once to the account user, stored sealed.
  readonly issueTOTPSecret: (userID: string) => Promise<{ secret: string; secretSealed: string; keyVersion: number }>;
  readonly verifyTOTP: (check: TOTPCheck) => Promise<number | null>;
  // A compact JWS of the payload under the mode's receipt key.
  readonly signReceipt: (request: ReceiptSignRequest) => Promise<string>;
};

const errorBodySchema = z.object({ error: z.string() });

async function readJSON<T>(response: Response, schema: z.ZodType<T>): Promise<T> {
  const body: unknown = await response.json();
  if (!response.ok) {
    const parsed = errorBodySchema.safeParse(body);
    throw createAppError(parsed.success && isErrorCode(parsed.data.error) ? parsed.data.error : 'ERR_INTERNAL');
  }
  return schema.parse(body);
}

async function readStream(response: Response): Promise<ReadableStream<Uint8Array>> {
  if (!response.ok || response.body === null) {
    await readJSON(response, z.unknown());
    throw createAppError('ERR_INTERNAL');
  }
  return response.body;
}

// The fetcher is the service binding's fetch in a Worker, or the vault
// app's own fetch in tests. The host is never resolved.
export function createVaultClient(fetcher: (request: Request) => Promise<Response>): VaultClient {
  const postJSON = async <T,>(path: string, body: unknown, schema: z.ZodType<T>): Promise<T> => {
    const response = await fetcher(new Request(`https://vault.internal${path}`, {
      method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body),
    }));
    return readJSON(response, schema);
  };
  const postStream = async (path: string, context: DocumentSealingContext, body: ReadableStream<Uint8Array>): Promise<ReadableStream<Uint8Array>> => {
    // Node's fetch needs duplex for a streamed body; Workers ignore it.
    const init: RequestInit & { duplex: 'half' } = { method: 'POST', headers: { [VAULT_CONTEXT_HEADER]: JSON.stringify(context) }, body, duplex: 'half' };
    const response = await fetcher(new Request(`https://vault.internal${path}`, init));
    return readStream(response);
  };
  const keySchema = z.object({ dataKeyWrapped: z.string(), keyVersion: z.number() });
  const fieldsSchema = z.object({ fields: z.record(z.string(), z.string()) });
  return {
    createDataKey: async (subject) => postJSON('/data-keys', subject, keySchema),
    sealDocument: async (context, document) => postStream('/documents/seal', context, document),
    openDocument: async (context, sealed) => postStream('/documents/open', context, sealed),
    sealFields: async (context, fields) => (await postJSON('/fields/seal', { context, fields }, fieldsSchema)).fields,
    openFields: async (context, sealed) => (await postJSON('/fields/open', { context, fields: sealed }, fieldsSchema)).fields,
    createAccountIndexKey: async (accountID) =>
      postJSON('/account-index-keys', { accountID }, z.object({ indexKeyWrapped: z.string(), keyVersion: z.number() })),
    computeIndexHMACs: async (account, labels) =>
      (await postJSON('/index-hmacs', { account, labels }, z.object({ hmacs: z.array(z.string()) }))).hmacs,
    computeIndexHMACAcrossAccounts: async (accounts, label) =>
      (await postJSON('/index-hmacs/accounts', { accounts, label }, z.object({ hmacs: z.array(z.string()) }))).hmacs,
    issueWebhookSecret: async (endpoint) =>
      postJSON('/webhook-secrets', endpoint, z.object({ secret: z.string(), secretWrapped: z.string(), keyVersion: z.number() })),
    signWebhook: async (request) => (await postJSON('/webhook-signatures', request, z.object({ signature: z.string() }))).signature,
    issueTOTPSecret: async (userID) =>
      postJSON('/totp-secrets', { userID }, z.object({ secret: z.string(), secretSealed: z.string(), keyVersion: z.number() })),
    verifyTOTP: async (check) => (await postJSON('/totp-checks', check, z.object({ step: z.number().nullable() }))).step,
    signReceipt: async (request) => (await postJSON('/receipt-signatures', request, z.object({ jws: z.string() }))).jws,
  };
}

// A held document sealed or opened in one call. For documents already
// bounded in memory; uploads stream through sealDocument instead.
export async function sealBytes(vault: VaultClient, context: DocumentSealingContext, bytes: Uint8Array): Promise<Uint8Array> {
  return readStreamBytes(await vault.sealDocument(context, streamBytes(bytes)));
}

export async function openBytes(vault: VaultClient, context: DocumentSealingContext, sealed: Uint8Array): Promise<Uint8Array> {
  return readStreamBytes(await vault.openDocument(context, streamBytes(sealed)));
}

const metadataObjectSchema = z.record(z.string(), z.unknown());

// An object's metadata as one sealed field named metadata, under the
// object's own key. Empty metadata is
// stored as none.
export async function sealMetadataField(vault: VaultClient, sealing: SealingContext, metadata: Readonly<Record<string, unknown>>): Promise<string | null> {
  if (Object.keys(metadata).length === 0) return null;
  return (await vault.sealFields(sealing, { metadata: JSON.stringify(metadata) }))['metadata'] ?? null;
}

// {} when there is none, or its data was deleted.
export async function openMetadataField(vault: VaultClient, sealing: SealingContext, sealed: string | null): Promise<Record<string, unknown>> {
  if (sealed === null) return {};
  const opened = (await vault.openFields(sealing, { metadata: sealed }))['metadata'] ?? '{}';
  let raw: unknown;
  try {
    raw = JSON.parse(opened);
  } catch (error) {
    throw createAppError('ERR_VAULT_OPEN_FAILED', error);
  }
  return metadataObjectSchema.parse(raw);
}

// One sealed JSON field, opened and parsed; the caller checks its shape.
export async function openJSONField(vault: VaultClient, sealing: SealingContext, field: { readonly name: string; readonly sealed: string }): Promise<unknown> {
  const opened = (await vault.openFields(sealing, { [field.name]: field.sealed }))[field.name] ?? 'null';
  try {
    return JSON.parse(opened);
  } catch (error) {
    throw createAppError('ERR_VAULT_OPEN_FAILED', error);
  }
}
