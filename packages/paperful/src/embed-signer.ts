// Browser only (import from "paperful/embed"): frames the signer page in
// the account's own page. The embedder adds its own origin as a fragment
// parameter (#origin=); the signer page accepts it only when it is one of
// the account's registered embed origins, and then posts its messages to
// that origin and no other (plan 0002, unit 3, R2-12). This side accepts a
// message only from the signer page's own origin and frame.
export type EmbedSignerOptions = {
  // signer_url from a created signature request.
  readonly signerURL: string;
  readonly container: HTMLElement;
  readonly title?: string;
  readonly onLoaded?: () => void;
  readonly onDownloaded?: () => void;
};

export type EmbeddedSigner = { readonly frame: HTMLIFrameElement; readonly remove: () => void };

const MESSAGE_LOADED = 'paperful:loaded';
const MESSAGE_DOWNLOADED = 'paperful:downloaded';

export function embedSigner(options: EmbedSignerOptions): EmbeddedSigner {
  const url = new URL(options.signerURL);
  const fragment = new URLSearchParams(url.hash.replace(/^#/u, ''));
  fragment.set('origin', window.location.origin);
  url.hash = fragment.toString();

  const frame = document.createElement('iframe');
  frame.title = options.title ?? 'Signature request';
  frame.referrerPolicy = 'no-referrer';
  frame.src = url.toString();
  frame.style.border = '0';
  frame.style.width = '100%';
  frame.style.height = '100%';

  const listener = (event: MessageEvent<unknown>): void => {
    if (event.origin !== url.origin || event.source !== frame.contentWindow) return;
    const message = event.data;
    const type = typeof message === 'object' && message !== null && 'type' in message ? message.type : null;
    if (type === MESSAGE_LOADED) options.onLoaded?.();
    if (type === MESSAGE_DOWNLOADED) options.onDownloaded?.();
  };
  window.addEventListener('message', listener);
  options.container.append(frame);
  return {
    frame,
    remove: () => {
      window.removeEventListener('message', listener);
      frame.remove();
    },
  };
}
