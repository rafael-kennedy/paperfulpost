// The signer page's entry (signer.html). The token is read from the
// fragment and the fragment is cleared at once, so the token stays out of
// history and of anything the page later shares. At top level the token
// is traded for the session cookie; in a frame it is kept in memory only.
import '@/ui/tokens.css';
import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { createSignerAPIClient, startSignerSession, type SignerCredential } from '@/signer/signer-api-client';
import { SignerPage, type SignerFrame, type SignerLoad } from '@/signer/signer-page';
import { readSignerFragment, readSignerLinkID } from '@/signer/signer-shared';

const { token, origin } = readSignerFragment(window.location.hash);
// The path's link ID must name the same request as the token (V13-3).
const linkID = readSignerLinkID(window.location.pathname);
history.replaceState(null, '', window.location.pathname);
const framed = window.self !== window.top;
const frame: SignerFrame = {
  framed,
  claimedOrigin: origin,
  post: (message, targetOrigin) => window.parent.postMessage(message, targetOrigin),
};

async function openCredential(): Promise<SignerCredential | null> {
  if (linkID === null) return null;
  if (framed) return token === null ? null : { kind: 'bearer', token, linkID };
  // A reload has no fragment and keeps the cookie set the first time.
  if (token !== null && !(await startSignerSession(token, linkID))) return null;
  return { kind: 'cookie' };
}

async function openSigner(): Promise<SignerLoad> {
  const credential = await openCredential();
  if (credential === null) return null;
  const client = createSignerAPIClient(credential);
  const signerData = await client.readData();
  return signerData === null ? null : { client, data: signerData };
}

// Started once, outside render.
const load = openSigner();
const root = document.getElementById('root');
if (root !== null) {
  createRoot(root).render(
    <StrictMode>
      <SignerPage load={load} frame={frame} />
    </StrictMode>,
  );
}
