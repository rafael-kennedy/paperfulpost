// The paperfulpost client: createPaperful(apiKey, options). A thin layer
// over the API's own types (generated/paperful-api.ts, from openapi.json):
// resource methods named as api.md names them, auto-pagination, automatic
// idempotency keys, streamed uploads, webhook verification and test
// helpers. A factory rather than `new Paperful()`: the repository's
// conventions allow classes only for errors.
import type { components } from './generated/paperful-api.ts';
import { API_VERSION, DEFAULT_BASE_URL, sendRequest, type RequestOptions, type RequestSpec, type TransportOptions } from './http-transport.ts';
import { createPagedList, type ListPage, type PagedList } from './paginate.ts';
import { toUploadSource, type UploadInput } from './upload-input.ts';
import { verifyWebhook, type VerifyWebhookOptions, type WebhookDelivery, type WebhookHeaders } from './verify-webhook.ts';

type Schemas = components['schemas'];
export type SignatureRequest = Schemas['SignatureRequest'];
export type Quote = Schemas['Quote'];
export type PaperfulFile = Schemas['File'];
export type WebhookEndpoint = Schemas['WebhookEndpoint'];
export type PaperfulEvent = Schemas['Event'];
export type Balance = Schemas['Balance'];
export type RequestLog = Schemas['RequestLog'];
export type CustodyTimeline = Schemas['CustodyTimeline'];

type WithUpload<T> = Omit<T, 'file'> & { readonly file?: UploadInput };
export type CreateSignatureRequestParams = WithUpload<Schemas['SignatureRequestCreate']>;
export type CreateQuoteParams = WithUpload<Schemas['QuoteCreate']>;
export type CreateFileParams = Omit<Schemas['FileCreate'], 'file'> & { readonly file: UploadInput };

export type ListParams = { readonly limit?: number; readonly starting_after?: string; readonly ending_before?: string };
export type ListSignatureRequestsParams = ListParams & {
  readonly status?: SignatureRequest['status'];
  readonly created?: { readonly gte?: string; readonly lte?: string };
  readonly updated?: { readonly gte?: string };
  // Top-level string metadata filters, metadata[key]=value.
  readonly metadata?: Readonly<Record<string, string>>;
};

export type PaperfulOptions = {
  readonly baseURL?: string;
  readonly apiVersion?: string;
  // Retries after the first attempt. Default 2.
  readonly maxRetries?: number;
  readonly timeoutMs?: number;
  readonly uploadTimeoutMs?: number;
  // The signing secret of a webhook endpoint, for webhooks.verify.
  readonly webhookSecret?: string | readonly string[];
  readonly fetch?: typeof fetch;
  readonly sleep?: (milliseconds: number) => Promise<void>;
};

type Send = <T>(spec: RequestSpec) => Promise<T>;

// The Idempotency-Key header field of a create, when the caller set one.
function keyOf(options: RequestOptions | undefined): { readonly idempotencyKey?: string } {
  return options?.idempotencyKey === undefined ? {} : { idempotencyKey: options.idempotencyKey };
}

// A list endpoint walked page by page from starting_after.
function listAt<T extends { readonly id: string }>(send: Send, path: string, params: ListParams): PagedList<T> {
  return createPagedList(
    async (cursor) => send<ListPage<T>>({ method: 'GET', path, query: { ...params, ...(cursor === undefined ? {} : { starting_after: cursor }) } }),
    params.starting_after,
  );
}

// An ID as one path segment, the rule the Python and Rust SDKs share.
// Empty, `.` and `..` are refused because URL parsing drops or collapses
// them (an update would become a create), and `/`, `?`, `#`, `%` and
// whitespace because they would be read as path, query, fragment or an
// escape. Anything else is percent-encoded. Thrown before any request.
function idSegment(id: string): string {
  if (id === '' || id === '.' || id === '..' || /[/?#%\s]/u.test(id)) throw new TypeError('An ID is not empty, . or .., and has no /, ?, #, % or whitespace.');
  return encodeURIComponent(id);
}

function createSignatureRequests(send: Send) {
  const post = async <T>(path: string, options: RequestOptions | undefined, json?: unknown): Promise<T> =>
    send<T>({ method: 'POST', path, ...(json === undefined ? {} : { json }), ...keyOf(options) });
  return {
    // file: a file_ ID, an https URL, or the PDF itself (Blob, bytes,
    // stream, or uploadFromPath from paperfulpost/node), streamed to the API.
    create: async (params: CreateSignatureRequestParams, options?: RequestOptions): Promise<SignatureRequest> => sendWithFile(send, { path: '/v1/signature_requests', params, options }),
    retrieve: async (id: string): Promise<SignatureRequest> => send<SignatureRequest>({ method: 'GET', path: `/v1/signature_requests/${idSegment(id)}` }),
    list: (params: ListSignatureRequestsParams = {}): PagedList<SignatureRequest> => listAt<SignatureRequest>(send, '/v1/signature_requests', params),
    cancel: async (id: string, options?: RequestOptions): Promise<SignatureRequest> => post<SignatureRequest>(`/v1/signature_requests/${idSegment(id)}/cancel`, options),
    // Issues new signer_url and pdf_url and revokes the old ones.
    issueSignerLink: async (id: string, options?: RequestOptions): Promise<SignatureRequest> => post<SignatureRequest>(`/v1/signature_requests/${idSegment(id)}/signer_link`, options),
    deleteData: async (id: string, options?: RequestOptions): Promise<SignatureRequest> => post<SignatureRequest>(`/v1/signature_requests/${idSegment(id)}/delete_data`, options),
    custodyTimeline: async (id: string): Promise<CustodyTimeline> => send<CustodyTimeline>({ method: 'GET', path: `/v1/signature_requests/${idSegment(id)}/custody_events` }),
    updateMetadata: async (id: string, metadata: Schemas['SignatureRequestMetadataUpdate']['metadata'], options?: RequestOptions): Promise<SignatureRequest> =>
      post<SignatureRequest>(`/v1/signature_requests/${idSegment(id)}/metadata`, options, { metadata }),
    extendOriginal: async (id: string, params: Schemas['OriginalExtend'], options?: RequestOptions): Promise<SignatureRequest> =>
      post<SignatureRequest>(`/v1/signature_requests/${idSegment(id)}/extend_original`, options, params),
    // Returns at once; the release waits for confirmation with a fresh sign-in in the dashboard.
    releaseOriginal: async (id: string, params: Schemas['OriginalRelease'], options?: RequestOptions): Promise<SignatureRequest> =>
      post<SignatureRequest>(`/v1/signature_requests/${idSegment(id)}/release_original`, options, params),
  };
}

type FileCall = { readonly path: string; readonly params: { readonly file?: UploadInput | undefined }; readonly options: RequestOptions | undefined };

async function sendWithFile<T>(send: Send, call: FileCall): Promise<T> {
  const { path, options } = call;
  const { file, ...fields } = call.params;
  const key = keyOf(options);
  if (file === undefined || typeof file === 'string') return send<T>({ method: 'POST', path, json: file === undefined ? fields : { ...fields, file }, ...key });
  return send<T>({ method: 'POST', path, upload: { fields, file: toUploadSource(file) }, ...key });
}

function createWebhookEndpoints(send: Send) {
  const idPath = (id: string): string => `/v1/webhook_endpoints/${idSegment(id)}`;
  return {
    // The signing secret is in this response only; keep it.
    create: async (params: Schemas['WebhookEndpointCreate'], options?: RequestOptions): Promise<WebhookEndpoint> =>
      send<WebhookEndpoint>({ method: 'POST', path: '/v1/webhook_endpoints', json: params, ...keyOf(options) }),
    retrieve: async (id: string): Promise<WebhookEndpoint> => send<WebhookEndpoint>({ method: 'GET', path: idPath(id) }),
    list: (params: ListParams = {}): PagedList<WebhookEndpoint> => listAt<WebhookEndpoint>(send, '/v1/webhook_endpoints', params),
    update: async (id: string, params: Schemas['WebhookEndpointUpdate']): Promise<WebhookEndpoint> => send<WebhookEndpoint>({ method: 'POST', path: idPath(id), json: params }),
    delete: async (id: string): Promise<Schemas['WebhookEndpointDeleted']> => send<Schemas['WebhookEndpointDeleted']>({ method: 'DELETE', path: idPath(id) }),
  };
}

function createEvents(send: Send) {
  return {
    // Oldest first, for 30 days: poll with starting_after set to the last
    // event seen.
    list: (params: ListParams = {}): PagedList<PaperfulEvent> => listAt<PaperfulEvent>(send, '/v1/events', params),
    retrieve: async (id: string): Promise<PaperfulEvent> => send<PaperfulEvent>({ method: 'GET', path: `/v1/events/${idSegment(id)}` }),
    resend: async (id: string): Promise<PaperfulEvent> => send<PaperfulEvent>({ method: 'POST', path: `/v1/events/${idSegment(id)}/resend` }),
  };
}

type VerifyOverrides = { readonly [Key in keyof VerifyWebhookOptions]?: VerifyWebhookOptions[Key] | undefined };

export type Paperful = ReturnType<typeof createPaperful>;

export function createPaperful(apiKey: string, options: PaperfulOptions = {}) {
  const transport: TransportOptions = {
    apiKey,
    baseURL: options.baseURL ?? DEFAULT_BASE_URL,
    apiVersion: options.apiVersion ?? API_VERSION,
    maxRetries: options.maxRetries ?? 2,
    timeoutMs: options.timeoutMs ?? 60_000,
    uploadTimeoutMs: options.uploadTimeoutMs ?? 600_000,
    fetch: options.fetch ?? ((input, init) => fetch(input, init)),
    sleep: options.sleep ?? (async (milliseconds) => new Promise((resolve) => { setTimeout(resolve, milliseconds); })),
  };
  const send: Send = async (spec) => sendRequest(transport, spec);
  return {
    signatureRequests: createSignatureRequests(send),
    quotes: {
      create: async (params: CreateQuoteParams, requestOptions?: RequestOptions): Promise<Quote> => sendWithFile<Quote>(send, { path: '/v1/quotes', params, options: requestOptions }),
    },
    files: {
      create: async (params: CreateFileParams, requestOptions?: RequestOptions): Promise<PaperfulFile> => sendWithFile<PaperfulFile>(send, { path: '/v1/files', params, options: requestOptions }),
      retrieve: async (id: string): Promise<PaperfulFile> => send<PaperfulFile>({ method: 'GET', path: `/v1/files/${idSegment(id)}` }),
    },
    webhookEndpoints: createWebhookEndpoints(send),
    events: createEvents(send),
    balance: { retrieve: async (): Promise<Balance> => send<Balance>({ method: 'GET', path: '/v1/balance' }) },
    requestLogs: {
      list: (params: ListParams = {}): PagedList<RequestLog> => listAt<RequestLog>(send, '/v1/request_logs', params),
    },
    // Test mode only: live keys get 404.
    testHelpers: {
      signatureRequests: {
        advance: async (id: string, params: Schemas['SignatureRequestAdvance']): Promise<SignatureRequest> =>
          send<SignatureRequest>({ method: 'POST', path: `/v1/test_helpers/signature_requests/${idSegment(id)}/advance`, json: params }),
      },
    },
    webhooks: {
      // Throws PaperfulWebhookError unless the delivery is signed with the
      // secret (overrides.secret, else options.webhookSecret) and recent.
      // An override that is undefined (an unset environment variable) is
      // ignored rather than replacing the secret with nothing.
      verify: async (payload: string | Uint8Array, headers: WebhookHeaders, overrides: VerifyOverrides = {}): Promise<WebhookDelivery> =>
        verifyWebhook(payload, headers, {
          secret: overrides.secret ?? options.webhookSecret ?? [],
          ...(overrides.toleranceSeconds === undefined ? {} : { toleranceSeconds: overrides.toleranceSeconds }),
          ...(overrides.nowSeconds === undefined ? {} : { nowSeconds: overrides.nowSeconds }),
        }),
    },
  };
}
