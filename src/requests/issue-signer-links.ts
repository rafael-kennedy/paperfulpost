// Signer and PDF links (plan 0006, The signer page; plan 0002, unit 3). The
// raw tokens appear only in the response that issues them; the database
// holds their HMACs under SIGNER_LINK_PEPPER. The signer token rides in
// the URL fragment, so it never reaches a server log; the PDF token is a
// path segment the files Worker redacts. The signer URL's path holds a
// random link ID, issued and rotated with the tokens and stored as its
// HMAC, because the page's frame-ancestors must be known when the page
// itself is served, before its script can send the token; a request ID
// alone opens nothing and shows nothing (verify-13, V13-3). signer_url
// stays an opaque URL (api.md).
import { computeHMAC, generateRandomToken } from '@/crypto/crypto-contract';
import type { IssuedLinks } from '@/requests/serialize-signature-request';
import type { APIDeps } from '@/api-kit/api-context';

export type IssuedLinkColumns = {
  readonly signerTokenHMAC: string; readonly signerLinkHMAC: string; readonly pdfTokenHMAC: string; readonly linksIssuedAt: Date;
};

// The link ID: 128 random bits.
const LINK_ID_BYTES = 16;

export async function issueSignerLinks(deps: Pick<APIDeps, 'origins' | 'secrets' | 'clock'>): Promise<{ links: IssuedLinks; columns: IssuedLinkColumns }> {
  const signerToken = generateRandomToken();
  const linkID = generateRandomToken(LINK_ID_BYTES);
  const pdfToken = generateRandomToken();
  return {
    links: { signerURL: `${deps.origins.app}/signer/${linkID}#token=${signerToken}`, pdfURL: `${deps.origins.files}/p/${pdfToken}.pdf` },
    columns: {
      signerTokenHMAC: await computeHMAC(deps.secrets.signerLinkPepper, signerToken),
      signerLinkHMAC: await computeHMAC(deps.secrets.signerLinkPepper, linkID),
      pdfTokenHMAC: await computeHMAC(deps.secrets.signerLinkPepper, pdfToken),
      linksIssuedAt: deps.clock.now(),
    },
  };
}
