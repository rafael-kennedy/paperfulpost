// The signer page's one fetch boundary (plan 0002, unit 3, R3-3). At top
// level the page trades the fragment token for the session cookie once;
// in a frame, where the cookie would be third party, it keeps the token in
// memory and sends it as a bearer header, never in a query string (R1-22).
// Every answer is parsed with the shared schema before the page sees it.
import { signerDataSchema, signerDownloadSchema, type SignerData } from '@/signer/signer-shared';

export type SignerCredential = { readonly kind: 'cookie' } | { readonly kind: 'bearer'; readonly token: string };

export type SignerAPIClient = {
  readonly readData: () => Promise<SignerData | null>;
  readonly createDownloadURL: () => Promise<string | null>;
};

function buildHeaders(credential: SignerCredential, json: boolean): Record<string, string> {
  return {
    ...(credential.kind === 'bearer' ? { authorization: `Bearer ${credential.token}` } : {}),
    ...(json ? { 'content-type': 'application/json' } : {}),
  };
}

// Posts the fragment token once; true when the cookie is set.
export async function startSignerSession(token: string): Promise<boolean> {
  const response = await fetch('/signer/session', {
    method: 'POST', credentials: 'same-origin', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ token }),
  });
  return response.status === 204;
}

export function createSignerAPIClient(credential: SignerCredential): SignerAPIClient {
  return {
    readData: async () => {
      const response = await fetch('/signer/data', { credentials: 'same-origin', headers: buildHeaders(credential, false) });
      if (!response.ok) return null;
      const parsed = signerDataSchema.safeParse(await response.json());
      return parsed.success ? parsed.data : null;
    },
    createDownloadURL: async () => {
      const response = await fetch('/signer/download', { method: 'POST', credentials: 'same-origin', headers: buildHeaders(credential, true), body: '{}' });
      if (!response.ok) return null;
      const parsed = signerDownloadSchema.safeParse(await response.json());
      return parsed.success ? parsed.data.url : null;
    },
  };
}
