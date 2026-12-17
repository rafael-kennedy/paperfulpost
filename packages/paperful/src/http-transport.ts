// One request path for every call: bearer auth, the dated version header,
// an Idempotency-Key set on every create and reused across retries
// (api.md, Idempotency), retries with backoff for network failures, 408,
// 429, 5xx and a key still in use, and the API's error body as a
// PaperfulError. A streamed upload that cannot be reopened is sent once.
import { PaperfulConnectionError, PaperfulError } from './paperful-error.ts';
import { createMultipartBody, flattenFields } from './multipart-stream.ts';
import type { UploadSource } from './upload-input.ts';

export const API_VERSION = '2027-01-15';
export const DEFAULT_BASE_URL = 'https://api.paperfulpost.com';

export type TransportOptions = {
  readonly apiKey: string;
  readonly baseURL: string;
  readonly apiVersion: string;
  readonly maxRetries: number;
  readonly timeoutMs: number;
  readonly uploadTimeoutMs: number;
  readonly fetch: typeof fetch;
  readonly sleep: (milliseconds: number) => Promise<void>;
};

export type RequestSpec = {
  readonly method: 'GET' | 'POST' | 'DELETE';
  readonly path: string;
  readonly query?: object;
  readonly json?: unknown;
  // Fields plus a file: sent as streamed multipart.
  readonly upload?: { readonly fields: unknown; readonly file: UploadSource };
  readonly idempotencyKey?: string;
};

export type RequestOptions = { readonly idempotencyKey?: string };

const RETRY_STATUSES = new Set([408, 429, 500, 502, 503, 504]);

function buildURL(options: TransportOptions, spec: RequestSpec): string {
  const url = new URL(spec.path, options.baseURL);
  for (const [name, value] of flattenFields(spec.query ?? {}, '')) url.searchParams.append(name, value);
  return url.toString();
}

function backoffMilliseconds(attempt: number, retryAfter: string | null): number {
  const seconds = Number(retryAfter);
  if (retryAfter !== null && Number.isFinite(seconds) && seconds >= 0) return Math.min(seconds, 30) * 1000;
  return Math.min(500 * 2 ** attempt, 8000) * (0.75 + Math.random() * 0.5);
}

type ErrorBody = { readonly error?: Readonly<Record<string, unknown>> };

function readText(source: Readonly<Record<string, unknown>> | undefined, key: string): string | null {
  const value = source?.[key];
  return typeof value === 'string' ? value : null;
}

async function readErrorBody(response: Response): Promise<PaperfulError> {
  const requestID = response.headers.get('request-id');
  const text = await response.text();
  let error: ErrorBody['error'];
  try {
    error = (JSON.parse(text) as ErrorBody).error;
  } catch {
    return new PaperfulError({ status: response.status, type: 'api_error', code: 'unparseable_response', message: `HTTP ${String(response.status)} with a body that is not JSON.`, param: null, docURL: null, requestID });
  }
  return new PaperfulError({
    status: response.status, type: readText(error, 'type') ?? 'api_error', code: readText(error, 'code') ?? 'unknown_error', message: readText(error, 'message') ?? `HTTP ${String(response.status)}`,
    param: readText(error, 'param'), docURL: readText(error, 'doc_url'), requestID: readText(error, 'request_id') ?? requestID,
  });
}

function shouldRetry(response: Response, error: PaperfulError): boolean {
  return RETRY_STATUSES.has(response.status) || error.code === 'idempotency_key_in_use';
}

function buildInit(options: TransportOptions, spec: RequestSpec, key: string | null): RequestInit & { duplex?: 'half' } {
  const headers = new Headers({ authorization: `Bearer ${options.apiKey}`, 'paperful-version': options.apiVersion, accept: 'application/json' });
  if (key !== null) headers.set('idempotency-key', key);
  if (spec.upload !== undefined) {
    const multipart = createMultipartBody(flattenFields(spec.upload.fields, ''), spec.upload.file);
    headers.set('content-type', multipart.contentType);
    return { method: spec.method, headers, body: multipart.stream, duplex: 'half', signal: AbortSignal.timeout(options.uploadTimeoutMs) };
  }
  if (spec.json !== undefined) headers.set('content-type', 'application/json');
  return { method: spec.method, headers, ...(spec.json === undefined ? {} : { body: JSON.stringify(spec.json) }), signal: AbortSignal.timeout(options.timeoutMs) };
}

type Attempt = { readonly done: true; readonly response: Response } | { readonly done: false; readonly error: unknown; readonly wait: number };

type AttemptContext = { readonly options: TransportOptions; readonly spec: RequestSpec; readonly key: string | null; readonly attempt: number };

async function attemptOnce(context: AttemptContext): Promise<Attempt> {
  const { options, spec, key, attempt } = context;
  const canRetry = attempt < options.maxRetries && (spec.upload === undefined || spec.upload.file.replayable);
  let response: Response;
  try {
    response = await options.fetch(buildURL(options, spec), buildInit(options, spec, key));
  } catch (cause) {
    if (!canRetry) throw new PaperfulConnectionError('No response from the API.', { cause });
    return { done: false, error: cause, wait: backoffMilliseconds(attempt, null) };
  }
  if (response.ok) return { done: true, response };
  const error = await readErrorBody(response);
  if (!canRetry || !shouldRetry(response, error)) throw error;
  return { done: false, error, wait: backoffMilliseconds(attempt, response.headers.get('retry-after')) };
}

export async function sendRequest<T>(options: TransportOptions, spec: RequestSpec): Promise<T> {
  const key = spec.method === 'GET' ? null : (spec.idempotencyKey ?? crypto.randomUUID());
  for (let attempt = 0; ; attempt += 1) {
    const result = await attemptOnce({ options, spec, key, attempt });
    if (result.done) return (await result.response.json()) as T;
    await options.sleep(result.wait);
  }
}
