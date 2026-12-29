// Node-only. The Cloudflare and Neon REST calls the production scripts
// make, each answer checked by a schema. A request body may hold a
// database password, so no error built here ever includes one: errors
// name the call and the vendor's own error codes and messages.
import { z } from 'zod';
import { stopScript, type CommandRunner } from './production-terminal.ts';

export type Fetcher = (url: string, init: RequestInit) => Promise<Response>;

const CLOUDFLARE_API = 'https://api.cloudflare.com/client/v4';
const NEON_API = 'https://console.neon.tech/api/v2';

function failCall(call: string, detail: string): never {
  return stopScript(`${call} failed: ${detail}`);
}

const cloudflareEnvelopeSchema = z.object({
  success: z.boolean(),
  errors: z.array(z.object({ code: z.number(), message: z.string() })).default([]),
  result: z.unknown(),
});

export type HyperdriveOrigin = {
  readonly host: string;
  readonly port: number;
  readonly database: string;
  readonly user: string;
  readonly password: string;
};

const namedIDSchema = z.object({ id: z.string(), name: z.string() });
const kvNamespaceSchema = z.object({ id: z.string(), title: z.string() });
const queueSchema = z.object({ queue_id: z.string(), queue_name: z.string() });
const hyperdriveSchema = namedIDSchema.extend({ caching: z.object({ disabled: z.boolean().optional() }).optional() });

const accessRuleSchema = z.record(z.string(), z.unknown());
const accessApplicationSchema = z.object({
  id: z.string(),
  name: z.string(),
  type: z.string(),
  domain: z.string().optional(),
  aud: z.string(),
  allowed_idps: z.array(z.string()).optional(),
  session_duration: z.string().optional(),
  policies: z.array(z.object({
    decision: z.string(),
    include: z.array(accessRuleSchema).default([]),
    exclude: z.array(accessRuleSchema).default([]),
    require: z.array(accessRuleSchema).default([]),
  })).default([]),
});
export type AccessApplication = z.infer<typeof accessApplicationSchema>;
const identityProviderSchema = z.object({ id: z.string(), type: z.string(), name: z.string() });
export type IdentityProvider = z.infer<typeof identityProviderSchema>;

const logpushJobSchema = z.object({ id: z.number(), name: z.string().nullish(), dataset: z.string(), enabled: z.boolean().optional() });
export type LogpushJob = z.infer<typeof logpushJobSchema>;

type CloudflareCall = { readonly method: string; readonly path: string; readonly body?: unknown; readonly text?: string };

export function createCloudflareAPI(options: { readonly accountID: string; readonly token: string; readonly fetcher: Fetcher }) {
  const account = `${CLOUDFLARE_API}/accounts/${options.accountID}`;
  const call = async <T>(request: CloudflareCall, schema: z.ZodType<T>): Promise<T> => {
    const response = await options.fetcher(`${account}${request.path}`, {
      method: request.method,
      headers: { authorization: `Bearer ${options.token}`, 'content-type': request.text === undefined ? 'application/json' : 'text/plain' },
      ...(request.body === undefined ? {} : { body: JSON.stringify(request.body) }),
      ...(request.text === undefined ? {} : { body: request.text }),
    });
    const parsed = cloudflareEnvelopeSchema.safeParse(await response.json().catch(() => null));
    const label = `Cloudflare ${request.method} ${request.path.replace(/\?.*$/u, '')}`;
    if (!parsed.success) failCall(label, `HTTP ${String(response.status)} with no API answer`);
    if (!parsed.data.success) failCall(label, parsed.data.errors.map((error) => `${String(error.code)} ${error.message}`).join('; '));
    return schema.parse(parsed.data.result);
  };
  return {
    listR2Buckets: async () => (await call({ method: 'GET', path: '/r2/buckets?per_page=1000' }, z.object({ buckets: z.array(z.object({ name: z.string() })) }))).buckets,
    createR2Bucket: async (name: string, locationHint: string) => {
      await call({ method: 'POST', path: '/r2/buckets', body: { name, locationHint } }, z.unknown());
    },
    listKVNamespaces: async () => call({ method: 'GET', path: '/storage/kv/namespaces?per_page=100' }, z.array(kvNamespaceSchema)),
    createKVNamespace: async (title: string) => call({ method: 'POST', path: '/storage/kv/namespaces', body: { title } }, kvNamespaceSchema),
    putKVValue: async (namespaceID: string, key: string, value: string) => {
      await call({ method: 'PUT', path: `/storage/kv/namespaces/${namespaceID}/values/${encodeURIComponent(key)}`, text: value }, z.unknown());
    },
    listQueues: async () => call({ method: 'GET', path: '/queues?per_page=100' }, z.array(queueSchema)),
    createQueue: async (name: string) => call({ method: 'POST', path: '/queues', body: { queue_name: name } }, queueSchema),
    setQueueRetention: async (queueID: string, seconds: number) => {
      await call({ method: 'PATCH', path: `/queues/${queueID}`, body: { settings: { message_retention_period: seconds } } }, z.unknown());
    },
    listHyperdriveConfigs: async () => call({ method: 'GET', path: '/hyperdrive/configs' }, z.array(hyperdriveSchema)),
    // Caching stays off: the app's row-level security reads settings that
    // live only inside one transaction, so a cached answer could be another
    // account's.
    createHyperdriveConfig: async (name: string, origin: HyperdriveOrigin) => call({
      method: 'POST', path: '/hyperdrive/configs', body: { name, origin: { scheme: 'postgresql', ...origin }, caching: { disabled: true } },
    }, namedIDSchema),
    updateHyperdriveConfig: async (configID: string, origin: HyperdriveOrigin | null) => {
      const body = { ...(origin === null ? {} : { origin: { scheme: 'postgresql', ...origin } }), caching: { disabled: true } };
      await call({ method: 'PATCH', path: `/hyperdrive/configs/${configID}`, body }, z.unknown());
    },
    listAccessApplications: async () => call({ method: 'GET', path: '/access/apps' }, z.array(accessApplicationSchema)),
    // Workers trace events are an account dataset. An account with no job
    // answers null.
    listLogpushJobs: async () => (await call({ method: 'GET', path: '/logpush/jobs' }, z.array(logpushJobSchema).nullable())) ?? [],
    listIdentityProviders: async () => call({ method: 'GET', path: '/access/identity_providers' }, z.array(identityProviderSchema)),
  };
}

export type CloudflareAPI = ReturnType<typeof createCloudflareAPI>;

const tokenAnswerSchema = z.object({ type: z.string(), token: z.string().min(1) });

// The API token: PFP_CLOUDFLARE_API_TOKEN when set (the scoped token the
// runbook creates, since wrangler's login does not carry the Access read
// scope), otherwise the token of the owner's wrangler login.
export async function readCloudflareToken(run: CommandRunner, environment: Readonly<Record<string, string | undefined>>): Promise<string> {
  const scoped = environment['PFP_CLOUDFLARE_API_TOKEN'] ?? '';
  if (scoped !== '') return scoped;
  const answer = await run('pnpm', ['exec', 'wrangler', 'auth', 'token', '--json']);
  if (answer.code !== 0) failCall('wrangler auth token', 'run `pnpm exec wrangler login` first');
  const parsed = tokenAnswerSchema.safeParse(JSON.parse(answer.stdout.slice(answer.stdout.indexOf('{'))));
  return parsed.success ? parsed.data.token : failCall('wrangler auth token', 'the answer held no token');
}

const neonBranchSchema = z.object({ id: z.string(), name: z.string(), created_at: z.string(), current_state: z.string().optional() });
export type NeonBranch = z.infer<typeof neonBranchSchema>;

export function createNeonAPI(options: { readonly apiKey: string; readonly projectID: string; readonly fetcher: Fetcher }) {
  const project = `${NEON_API}/projects/${options.projectID}`;
  const call = async <T>(request: CloudflareCall, schema: z.ZodType<T>): Promise<T> => {
    const response = await options.fetcher(`${project}${request.path}`, {
      method: request.method,
      headers: { authorization: `Bearer ${options.apiKey}`, 'content-type': 'application/json', accept: 'application/json' },
      ...(request.body === undefined ? {} : { body: JSON.stringify(request.body) }),
    });
    const answer: unknown = await response.json().catch(() => null);
    const label = `Neon ${request.method} ${request.path}`;
    if (!response.ok) failCall(label, `HTTP ${String(response.status)} ${z.object({ message: z.string() }).safeParse(answer).data?.message ?? ''}`);
    return schema.parse(answer);
  };
  return {
    // No endpoints in the body, so the branch has no compute: it is a
    // restore point that costs storage only, and Neon removes it at
    // expires_at.
    createBranch: async (name: string, expiresAt: Date) => (await call({
      method: 'POST', path: '/branches', body: { branch: { name, expires_at: expiresAt.toISOString() } },
    }, z.object({ branch: neonBranchSchema }))).branch,
    readBranch: async (branchID: string) => (await call({ method: 'GET', path: `/branches/${branchID}` }, z.object({ branch: neonBranchSchema }))).branch,
    listBranches: async () => (await call({ method: 'GET', path: '/branches' }, z.object({ branches: z.array(neonBranchSchema) }))).branches,
    deleteBranch: async (branchID: string) => {
      await call({ method: 'DELETE', path: `/branches/${branchID}` }, z.unknown());
    },
  };
}

export type NeonAPI = ReturnType<typeof createNeonAPI>;
