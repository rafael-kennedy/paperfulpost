// The test key the server works with, and a new one while a person approves
// it. The key is PAPERFUL_KEY, else the one saved by `paperfulpost login` or
// by an earlier approval. The API answers a new key at once, but the key
// works only after the person approves its link in the dashboard; until then
// the raw key stays here and never reaches the model.
import { z } from 'zod';
import { createPaperful, type Paperful } from 'paperfulpost';
import { readConfig, resolveConfigDirectory, writeConfig } from 'paperfulpost/cli-config';
import { PaperfulError } from 'paperfulpost/errors';

const DEFAULT_API_URL = 'https://api.paperfulpost.com';
const POLL_MS = 2000;
// Under the minute after which MCP clients commonly give up on a tool call.
const MAX_WAIT_MS = 40_000;

const approvalSchema = z.object({
  key: z.string().startsWith('pfp_test_'), hint: z.string(), approval_url: z.url(), expires: z.iso.datetime(),
});

// The API's error body, for the same tool error every other call gives.
const refusalSchema = z.object({ error: z.object({ type: z.string(), code: z.string(), message: z.string(), param: z.string().nullable(), doc_url: z.string().nullable() }) });

async function readRefusal(response: Response): Promise<PaperfulError> {
  const unreadable = { type: 'api_error', code: 'unknown_error', message: `HTTP ${String(response.status)}`, param: null, doc_url: null };
  const { doc_url: docURL, ...error } = refusalSchema.safeParse(await response.json().catch(() => null)).data?.error ?? unreadable;
  return new PaperfulError({ ...error, docURL, status: response.status, requestID: response.headers.get('request-id') });
}

type RequestedKey = { readonly key: string; readonly client: Paperful; readonly expiresAt: number };

export type KeyAnswer =
  | { readonly status: 'none' }
  | { readonly status: 'pending' }
  | { readonly status: 'expired' }
  | { readonly status: 'active'; readonly key: string; readonly savedTo: string | null; readonly inUse: boolean };

export type KeySessionOptions = {
  readonly env: Readonly<Record<string, string | undefined>>;
  readonly fetch: typeof fetch;
  readonly sleep: (milliseconds: number) => Promise<void>;
  readonly now: () => number;
};

export type KeySession = {
  // Null until there is a key.
  readonly readClient: () => Paperful | null;
  readonly requestKey: (name: string) => Promise<{ readonly approvalURL: string; readonly hint: string; readonly expires: string }>;
  readonly awaitKey: () => Promise<KeyAnswer>;
};

function readVariable(env: KeySessionOptions['env'], name: string): string | undefined {
  const value = env[name];
  return value === '' ? undefined : value;
}

// Whether the API takes the key yet. Any refusal but "invalid key" is thrown.
async function isActive(client: Paperful): Promise<boolean> {
  try {
    await client.balance.retrieve();
    return true;
  } catch (error) {
    if (error instanceof PaperfulError && error.code === 'invalid_api_key') return false;
    throw error;
  }
}

export async function openKeySession(options: KeySessionOptions): Promise<KeySession> {
  const { env } = options;
  const configDirectory = resolveConfigDirectory(env);
  const saved = await readConfig(configDirectory);
  const environmentKey = readVariable(env, 'PAPERFUL_KEY');
  // The saved URL goes with the saved key, never with PAPERFUL_KEY.
  const apiURL = readVariable(env, 'PAPERFUL_API_URL') ?? (environmentKey === undefined ? saved?.apiURL : undefined);
  const baseURL = apiURL ?? DEFAULT_API_URL;
  const openClient = (key: string): Paperful => createPaperful(key, { baseURL, fetch: options.fetch });

  const startKey = environmentKey ?? saved?.apiKey;
  let client = startKey === undefined ? null : openClient(startKey);
  let requested: RequestedKey | null = null;

  const requestKey: KeySession['requestKey'] = async (name) => {
    const response = await options.fetch(new URL('/v1/api_key_approvals', baseURL), {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ name }),
    });
    if (!response.ok) throw await readRefusal(response);
    const { key, hint, approval_url: approvalURL, expires } = approvalSchema.parse(await response.json());
    requested = { key, client: openClient(key), expiresAt: Date.parse(expires) };
    return { approvalURL, hint, expires };
  };

  // Null when the file cannot be written: the key still works until restart.
  const saveKey = async (key: string): Promise<string | null> => {
    try {
      return await writeConfig(configDirectory, { apiKey: key, ...(apiURL === undefined ? {} : { apiURL }) });
    } catch {
      return null;
    }
  };

  const adoptKey = async (approved: RequestedKey): Promise<KeyAnswer> => {
    const inUse = environmentKey === undefined;
    if (inUse) client = approved.client;
    return { status: 'active', key: approved.key, inUse, savedTo: inUse ? await saveKey(approved.key) : null };
  };

  const awaitKey: KeySession['awaitKey'] = async () => {
    const waiting = requested;
    if (waiting === null) return { status: 'none' };
    const until = options.now() + MAX_WAIT_MS;
    for (;;) {
      if (await isActive(waiting.client)) return adoptKey(waiting);
      if (options.now() >= waiting.expiresAt) return { status: 'expired' };
      if (options.now() >= until) return { status: 'pending' };
      await options.sleep(POLL_MS);
    }
  };

  return { readClient: () => client, requestKey, awaitKey };
}
