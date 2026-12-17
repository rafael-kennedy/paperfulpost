# SDKs

Both SDKs are generated from the API's OpenAPI spec (`openapi.json`, emitted from the routes) plus a thin hand-written client. A check fails the build when either drifts from the spec. They are not published to a package registry yet.

## TypeScript: `paperful`

Zero runtime dependencies; uses `fetch` and WebCrypto. It runs on Node 22, Workers and Deno. Uploads send a streamed request body (`duplex: 'half'`), which Firefox and Safari do not send and Chrome sends only over HTTP/2, so in a browser pass a `file_` ID or an `https` URL instead of the file. Calls without a file and `webhooks.verify` work in browsers, but an API key does not belong in browser code.

```ts
import { createPaperful } from 'paperful';
const pf = createPaperful(process.env.PAPERFUL_KEY!);
```

| Import | Contents |
| --- | --- |
| `paperful` | `createPaperful(apiKey, options)` and the resources |
| `paperful/errors` | `PaperfulError`, `PaperfulConnectionError`, `PaperfulWebhookError` |
| `paperful/webhooks` | `verifyWebhook`, `signWebhook`, `createWebhookHeaders` |
| `paperful/node` | `uploadFromPath(path)` |
| `paperful/embed` | `embedSigner({ signerURL, container, onLoaded, onDownloaded })` (browser) |
| `paperful/api-types` | the generated `paths`, `components` and `operations` types |

Options: `baseURL`, `apiVersion`, `maxRetries` (default 2), `timeoutMs` (60 s), `uploadTimeoutMs` (10 min), `webhookSecret`, `fetch`.

**Uploads stream.** `file` takes a `file_` ID, an `https` URL, a `Blob`, bytes, a `ReadableStream`, any async iterable of bytes (a Node `ReadStream`), or `uploadFromPath`. Everything but a string is sent as streamed multipart, read as the network takes it. A source that can be reopened (a path, a `Blob`, bytes) is retried; a one-shot stream is sent once, and a failure is a `PaperfulConnectionError` you can retry yourself with the same `idempotencyKey` option.

**Retries.** Network failures, 408, 429, 5xx and `idempotency_key_in_use` retry with backoff, honoring `Retry-After`, with one `Idempotency-Key` per call. Pass your own with `{ idempotencyKey }`.

**Pagination.** `for await (const request of pf.signatureRequests.list({ status: 'completed' }))` walks every page; `.page()` gives one.

**Embedding the signer page.** `embedSigner` frames `signer_url` and adds your origin as `#origin=`. The signer page honors it only for an origin registered for your account, then posts `paperful:loaded` and `paperful:downloaded` to that origin alone, which `embedSigner` passes to your callbacks.

## Python: `paperful`

Managed with `uv`; depends on `httpx` and `attrs`. The generated package is `paperful._generated` (models and low-level endpoint functions); the client returns its model classes.

```python
import os
from pathlib import Path

from paperful import Paperful

pf = Paperful(os.environ["PAPERFUL_KEY"], webhook_secret=os.environ.get("PAPERFUL_WEBHOOK_SECRET"))
request = pf.signature_requests.create(file=Path("agreement.pdf"), signer={"name": "Example Holdings Test Co"})
for item in pf.signature_requests.list(status="completed"):
    print(item.id)
```

`file` takes a `file_` ID or an `https` URL as a `str`, or the PDF itself as bytes, a `pathlib.Path` (any `os.PathLike`), an open binary file or an iterator of bytes; everything but a `str` is streamed in 1 MB chunks. A `str` is always sent to the API as an ID or URL and never opened as a local path, so text from a user cannot name a file on your server. Retries, idempotency keys and pagination behave as in TypeScript. Methods are synchronous. Errors: `PaperfulError`, `PaperfulConnectionError`, `PaperfulWebhookError`.
