// A browser stand-in: sends the app Origin and JSON type the CSRF guard
// wants, and keeps the session cookie between requests.
export type TestResponse = { readonly status: number; readonly body: unknown; readonly headers: Headers };

export type TestClient = {
  readonly get: (path: string) => Promise<TestResponse>;
  readonly post: (path: string, body?: unknown) => Promise<TestResponse>;
  readonly put: (path: string, body?: unknown) => Promise<TestResponse>;
  readonly del: (path: string, body?: unknown) => Promise<TestResponse>;
  readonly raw: (path: string, init: RequestInit) => Promise<TestResponse>;
  readonly setSessionToken: (token: string | null) => void;
  readonly sessionToken: () => string | null;
};

export function createTestClient(fetcher: (request: Request) => Promise<Response>, origin: string, cookieName: string): TestClient {
  let token: string | null = null;

  const send = async (path: string, init: RequestInit): Promise<TestResponse> => {
    const headers = new Headers(init.headers);
    if (!headers.has('origin')) headers.set('origin', origin);
    if (token !== null) headers.set('cookie', `${cookieName}=${token}`);
    const response = await fetcher(new Request(`${origin}${path}`, { ...init, headers }));
    readSetCookie(response.headers);
    const text = await response.text();
    return { status: response.status, body: text.length === 0 ? null : parseBody(text), headers: response.headers };
  };

  const readSetCookie = (headers: Headers): void => {
    for (const cookie of headers.getSetCookie()) {
      const [pair] = cookie.split(';');
      if (pair === undefined) continue;
      const separator = pair.indexOf('=');
      if (pair.slice(0, separator) !== cookieName) continue;
      const value = pair.slice(separator + 1);
      token = value.length === 0 || /max-age=0/iu.test(cookie) ? null : value;
    }
  };

  const json = (method: string) => async (path: string, body?: unknown) =>
    send(path, { method, headers: { 'content-type': 'application/json' }, body: JSON.stringify(body ?? {}) });

  return {
    get: async (path) => send(path, { method: 'GET' }),
    post: json('POST'),
    put: json('PUT'),
    del: json('DELETE'),
    raw: send,
    setSessionToken: (value) => {
      token = value;
    },
    sessionToken: () => token,
  };
}

function parseBody(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    return text;
  }
}
