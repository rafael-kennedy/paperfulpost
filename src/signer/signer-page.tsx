// The signer page (plan 0006, The signer page; plan 0002, unit 3): who
// sent the document, how to print and mail it, the download, the
// accommodation note and the sender's support contact. Every word is a
// copy key. Framed, it tells the embedder it loaded and that the PDF was
// downloaded, only at an origin selectMessageOrigin accepted (R2-12).
import { useEffect, useState } from 'react';
import { parseSupportContact } from '@/accounts/accounts-shared';
import { readCopy } from '@/copy/copy-shared';
import type { SignerAPIClient } from '@/signer/signer-api-client';
import { SIGNER_MESSAGES, selectMessageOrigin, type SignerData, type SignerMessage } from '@/signer/signer-shared';
import { Button } from '@/ui/button';
import { Notice } from '@/ui/notice';

export type SignerFrame = {
  readonly framed: boolean;
  // The embedder's claimed origin, from #origin=.
  readonly claimedOrigin: string | null;
  readonly post: (message: { readonly type: SignerMessage }, targetOrigin: string) => void;
};

// What the entry opens: the client for this signer and its data, or null
// when the link is not live (or was never valid).
export type SignerLoad = { readonly client: SignerAPIClient; readonly data: SignerData } | null;

type PageState = { readonly kind: 'loading' } | { readonly kind: 'unavailable' } | { readonly kind: 'ready'; readonly data: SignerData; readonly client: SignerAPIClient };
type DownloadState = 'idle' | 'busy' | 'done' | 'failed';

// Saves the fetched PDF from memory: the page never navigates to the files
// origin, so a failure shows the error notice here, never the files
// origin's answer (verify-13, V13-6).
function saveDownload(pdf: Blob): void {
  const url = URL.createObjectURL(pdf);
  const link = document.createElement('a');
  link.href = url;
  link.download = 'document.pdf';
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 60_000);
}

function DownloadNotice({ state }: { readonly state: DownloadState }) {
  switch (state) {
    case 'idle':
    case 'busy':
      return null;
    case 'done':
      return <Notice tone="success">{readCopy('COPY_SIGNER_DOWNLOADED')}</Notice>;
    case 'failed':
      return <Notice tone="danger">{readCopy('COPY_SIGNER_DOWNLOAD_FAILED')}</Notice>;
  }
}

function SignerDocument({ data, client, notify }: { readonly data: SignerData; readonly client: SignerAPIClient; readonly notify: (type: SignerMessage) => void }) {
  const [download, setDownload] = useState<DownloadState>('idle');
  const support = data.support_contact === null ? null : parseSupportContact(data.support_contact);
  const onDownload = async () => {
    setDownload('busy');
    const pdf = await client.downloadPDF();
    if (pdf === null) {
      setDownload('failed');
      return;
    }
    saveDownload(pdf);
    setDownload('done');
    notify(SIGNER_MESSAGES.downloaded);
  };
  return (
    <>
      {data.test_mode ? <Notice tone="danger">{readCopy('COPY_SIGNER_TEST_MODE')}</Notice> : null}
      <p className="text-ink-soft">{readCopy('COPY_SIGNER_SENT_BY', { account: data.account_name })}</p>
      <h1 className="text-3xl">{readCopy('COPY_SIGNER_TITLE')}</h1>
      <p>{readCopy('COPY_SIGNER_INSTRUCTIONS')}</p>
      <p>{readCopy('COPY_SIGNER_PRINT_SIZE')}</p>
      <p className="text-ink-soft">{readCopy('COPY_SIGNER_PAGE_COUNT', { count: data.page_count })}</p>
      <Button busy={download === 'busy'} onClick={() => void onDownload()}>{readCopy('COPY_SIGNER_DOWNLOAD')}</Button>
      <DownloadNotice state={download} />
      <section aria-labelledby="signer-help" className="grid gap-2 border-t border-rule pt-4">
        <h2 id="signer-help" className="text-xl">{readCopy('COPY_SIGNER_SUPPORT')}</h2>
        <p>{readCopy('COPY_SIGNER_ACCOMMODATION')}</p>
        {support === null ? null : <p><a href={support} rel="noreferrer" target="_blank">{support.replace(/^mailto:/u, '')}</a></p>}
      </section>
    </>
  );
}

function SignerBody({ state, notify }: { readonly state: PageState; readonly notify: (type: SignerMessage) => void }) {
  switch (state.kind) {
    case 'loading':
      return <p role="status">{readCopy('COPY_SIGNER_LOADING')}</p>;
    case 'unavailable':
      return <Notice tone="danger">{readCopy('COPY_SIGNER_UNAVAILABLE')}</Notice>;
    case 'ready':
      return <SignerDocument data={state.data} client={state.client} notify={notify} />;
  }
}

export function SignerPage({ load, frame }: { readonly load: Promise<SignerLoad>; readonly frame: SignerFrame }) {
  const [state, setState] = useState<PageState>({ kind: 'loading' });
  const [targetOrigin, setTargetOrigin] = useState<string | null>(null);
  useEffect(() => {
    void load.then((opened) => {
      if (opened === null) {
        setState({ kind: 'unavailable' });
        return;
      }
      setState({ kind: 'ready', ...opened });
      const origin = selectMessageOrigin(frame.claimedOrigin, opened.data.embed_origins, frame.framed);
      setTargetOrigin(origin);
      if (origin !== null) frame.post({ type: SIGNER_MESSAGES.loaded }, origin);
    });
  }, [load, frame]);
  const notify = (type: SignerMessage) => {
    if (targetOrigin !== null) frame.post({ type }, targetOrigin);
  };
  return (
    <main className="mx-auto grid max-w-2xl gap-4 px-6 py-10">
      <SignerBody state={state} notify={notify} />
    </main>
  );
}
