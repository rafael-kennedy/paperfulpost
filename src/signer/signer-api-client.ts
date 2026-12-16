// The signer page's one fetch boundary (plan 0002, unit 3, R3-3). At top
// level the page trades the fragment token for the session cookie once;
// in a frame, where the cookie would be third party, it keeps the token in
// memory and sends it as a bearer header, with its path's link ID, never
// in a query string (R1-22). Every answer is parsed with the shared schema
// before the page sees it. The PDF itself is fetched from the files origin
// and handed to the page as a Blob, so a failed download leaves the signer
// on this page (verify-13, V13-6).
import { SIGNER_LINK_HEADER, signerDataSchema, signerDownloadSchema, type SignerData } from '@/signer/signer-shared';

export type SignerCredential = { readonly kind: 'cookie' } | { readonly kind: 'bearer'; readonly token: string; readonly linkID: string };

export type SignerAPIClient = {
  readonly readData: () => Promise<SignerData | null>;
  // The stamped PDF, or null when any step of the download failed.
  readonly downloadPDF: () => Promise<Blob | null>;
};

function buildHeaders(credential: SignerCredential, json: boolean): Record<string, string> {
  return {
    ...(credential.kind === 'bearer' ? { authorization: `Bearer ${credential.token}`, [SIGNER_LINK_HEADER]: credential.linkID } : {}),
    ...(json ? { 'content-type': 'application/json' } : {}),
  };
}

// Posts the fragment token and the path's link ID once; true when the
// cookie is set.
export async function startSignerSession(token: string, linkID: string): Promise<boolean> {
  const response = await fetch('/signer/session', {
    method: 'POST', credentials: 'same-origin', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ token, link: linkID }),
  });
  return response.status === 204;
}

async function createDownloadURL(credential: SignerCredential): Promise<string | null> {
  const response = await fetch('/signer/download', { method: 'POST', credentials: 'same-origin', headers: buildHeaders(credential, true), body: '{}' });
  if (!response.ok) return null;
  const parsed = signerDownloadSchema.safeParse(await response.json());
  return parsed.success ? parsed.data.url : null;
}

// The 5-minute link's PDF, read across origins (the files Worker allows
// this page's origin) with no credentials and no referrer.
async function fetchPDF(url: string): Promise<Blob | null> {
  try {
    const response = await fetch(url, { credentials: 'omit', referrerPolicy: 'no-referrer' });
    if (!response.ok || response.headers.get('content-type') !== 'application/pdf') return null;
    return await response.blob();
  } catch {
    return null;
  }
}

export function createSignerAPIClient(credential: SignerCredential): SignerAPIClient {
  return {
    readData: async () => {
      const response = await fetch('/signer/data', { credentials: 'same-origin', headers: buildHeaders(credential, false) });
      if (!response.ok) return null;
      const parsed = signerDataSchema.safeParse(await response.json());
      return parsed.success ? parsed.data : null;
    },
    downloadPDF: async () => {
      const url = await createDownloadURL(credential);
      return url === null ? null : fetchPDF(url);
    },
  };
}
