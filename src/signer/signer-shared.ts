// What the signer page and its routes share (unit 3): the display data
// /signer/data answers with, the messages the page posts to an embedding
// window, and the rule for whom it posts them to.
import { z } from 'zod';

// No signer name, address or status (plan 0006, The signer page).
export const signerDataSchema = z.object({
  account_name: z.string(),
  // mailto: or https: only, checked again at render; null otherwise.
  support_contact: z.string().nullable(),
  page_count: z.number().int(),
  test_mode: z.boolean(),
  // The origins of the request's mode that may embed the page; the page
  // posts messages only to one of them (R2-12).
  embed_origins: z.array(z.string()),
});
export type SignerData = z.infer<typeof signerDataSchema>;

export const signerDownloadSchema = z.object({ url: z.string() });
// The signer URL's path ID: 128 random bits, base64url (verify-13, V13-3).
export const SIGNER_LINK_ID_PATTERN = /^[A-Za-z0-9_-]{22}$/u;

// token: the fragment's signer token; link: the link ID in the page's
// path (/signer/{link ID}), which must name the same request.
export const signerSessionBodySchema = z.object({ token: z.string().regex(/^[A-Za-z0-9_-]{20,128}$/u), link: z.string().regex(SIGNER_LINK_ID_PATTERN) });

// The header a framed page sends its link ID in, beside the bearer token.
export const SIGNER_LINK_HEADER = 'paperful-signer-link';

// The link ID in the page's own path, or null.
export function readSignerLinkID(pathname: string): string | null {
  const linkID = pathname.replace(/^\/signer\//u, '');
  return linkID !== pathname && SIGNER_LINK_ID_PATTERN.test(linkID) ? linkID : null;
}

export const SIGNER_MESSAGES = { loaded: 'paperful:loaded', downloaded: 'paperful:downloaded' } as const;
export type SignerMessage = (typeof SIGNER_MESSAGES)[keyof typeof SIGNER_MESSAGES];

// The token and the embedder's origin from the page's fragment
// (#token=...&origin=..., the origin set by the SDK's embed()).
export function readSignerFragment(hash: string): { readonly token: string | null; readonly origin: string | null } {
  const params = new URLSearchParams(hash.replace(/^#/u, ''));
  return { token: params.get('token'), origin: params.get('origin') };
}

// The targetOrigin for the page's messages (R2-12): the origin the
// embedder claims, only when the page is framed and that origin is one the
// account stored for the request's mode. Never "*"; null means the page
// posts nothing.
export function selectMessageOrigin(claimed: string | null, embedOrigins: readonly string[], framed: boolean): string | null {
  if (!framed || claimed === null) return null;
  return embedOrigins.includes(claimed) ? claimed : null;
}
