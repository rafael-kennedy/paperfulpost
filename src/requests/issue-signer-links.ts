// Signer and PDF links (plan 0006, The signer page; plan 0002, unit 3). The
// raw tokens appear only in the response that issues them; the database
// holds their HMACs under SIGNER_LINK_PEPPER. The signer token rides in
// the URL fragment, so it never reaches a server log; the PDF token is a
// path segment the files Worker redacts. The signer URL's path names the
// request (not a secret), because the page's frame-ancestors must be
// known when the page itself is served, before its script can send the
// token (Deviations, unit 3).
import { computeHMAC, generateRandomToken } from '@/crypto/crypto-contract';
import type { IssuedLinks } from '@/requests/serialize-signature-request';
import type { APIDeps } from '@/server/api-context';

export type IssuedLinkColumns = { readonly signerTokenHMAC: string; readonly pdfTokenHMAC: string; readonly linksIssuedAt: Date };

export async function issueSignerLinks(deps: APIDeps, requestID: string): Promise<{ links: IssuedLinks; columns: IssuedLinkColumns }> {
  const signerToken = generateRandomToken();
  const pdfToken = generateRandomToken();
  return {
    links: { signerURL: `${deps.origins.app}/signer/${requestID}#token=${signerToken}`, pdfURL: `${deps.origins.files}/p/${pdfToken}.pdf` },
    columns: {
      signerTokenHMAC: await computeHMAC(deps.secrets.signerLinkPepper, signerToken),
      pdfTokenHMAC: await computeHMAC(deps.secrets.signerLinkPepper, pdfToken),
      linksIssuedAt: deps.clock.now(),
    },
  };
}
