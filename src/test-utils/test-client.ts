// Calls the API app the way an integration does: a bearer key, JSON or
// multipart bodies, an optional Idempotency-Key. Returns the parsed body.
import type { TestApp } from '@/test-utils/setup-app';

export type APIResponse = { readonly status: number; readonly headers: Headers; readonly body: Record<string, unknown> };

type CallOptions = {
  readonly json?: unknown;
  readonly form?: FormData;
  readonly idempotencyKey?: string;
  readonly headers?: Readonly<Record<string, string>>;
};

export type TestClient = {
  readonly get: (path: string, options?: CallOptions) => Promise<APIResponse>;
  readonly post: (path: string, options?: CallOptions) => Promise<APIResponse>;
  readonly delete: (path: string, options?: CallOptions) => Promise<APIResponse>;
};

function buildInit(method: string, rawKey: string | null, options: CallOptions): RequestInit {
  const headers = new Headers(options.headers);
  if (rawKey !== null) headers.set('authorization', `Bearer ${rawKey}`);
  if (options.idempotencyKey !== undefined) headers.set('idempotency-key', options.idempotencyKey);
  if (options.json !== undefined) {
    headers.set('content-type', 'application/json');
    return { method, headers, body: JSON.stringify(options.json) };
  }
  return { method, headers, body: options.form ?? null };
}

export function createTestClient(app: TestApp, rawKey: string | null): TestClient {
  const call = (method: string) => async (path: string, options: CallOptions = {}): Promise<APIResponse> => {
    const response = await app.api.request(`https://api.paperfulpost.test${path}`, buildInit(method, rawKey, options));
    const text = await response.text();
    const body = (text === '' ? {} : JSON.parse(text)) as Record<string, unknown>;
    return { status: response.status, headers: response.headers, body };
  };
  return { get: call('GET'), post: call('POST'), delete: call('DELETE') };
}

// The error code of an error response, for short assertions.
export function errorCode(response: APIResponse): string | undefined {
  const error = response.body['error'];
  if (typeof error !== 'object' || error === null || !('code' in error)) return undefined;
  return typeof error.code === 'string' ? error.code : undefined;
}
