# SDKs

Each SDK is generated from the API's OpenAPI spec (`openapi.json`, emitted from the routes) plus a thin hand-written client. A check fails the build when any of them drifts from the spec. They are not published to a package registry yet.

**IDs.** Every SDK refuses an ID that is empty, `.` or `..`, or holds `/`, `?`, `#`, `%` or whitespace, before anything is sent (TypeScript throws a `TypeError`, Python raises `ValueError`, Rust returns `Error::InvalidParams`), and percent-encodes any other ID as one path segment, so an ID from user input cannot reach another route.

## TypeScript: `paperfulpost`

Zero runtime dependencies; uses `fetch` and WebCrypto. It runs on Node 22, Workers and Deno. Uploads send a streamed request body (`duplex: 'half'`), which Firefox and Safari do not send and Chrome sends only over HTTP/2, so in a browser pass a `file_` ID or an `https` URL instead of the file. Calls without a file and `webhooks.verify` work in browsers, but an API key does not belong in browser code.

```ts
import { createPaperful } from 'paperfulpost';
const pf = createPaperful(process.env.PAPERFUL_KEY!);
```

| Import | Contents |
| --- | --- |
| `paperfulpost` | `createPaperful(apiKey, options)` and the resources |
| `paperfulpost/errors` | `PaperfulError`, `PaperfulConnectionError`, `PaperfulWebhookError` |
| `paperfulpost/webhooks` | `verifyWebhook`, `signWebhook`, `createWebhookHeaders` |
| `paperfulpost/node` | `uploadFromPath(path)` |
| `paperfulpost/embed` | `embedSigner({ signerURL, container, onLoaded, onDownloaded })` (browser) |
| `paperfulpost/api-types` | the generated `paths`, `components` and `operations` types |

Options: `baseURL`, `apiVersion`, `maxRetries` (default 2), `timeoutMs` (60 s), `uploadTimeoutMs` (10 min), `webhookSecret`, `fetch`.

**Uploads stream.** `file` takes a `file_` ID, an `https` URL, a `Blob`, bytes, a `ReadableStream`, any async iterable of bytes (a Node `ReadStream`), or `uploadFromPath`. Everything but a string is sent as streamed multipart, read as the network takes it. A source that can be reopened (a path, a `Blob`, bytes) is retried; a one-shot stream is sent once, and a failure is a `PaperfulConnectionError` you can retry yourself with the same `idempotencyKey` option.

**Retries.** Network failures, 408, 429, 5xx and `idempotency_key_in_use` retry with backoff, honoring `Retry-After`, with one `Idempotency-Key` per call. Pass your own with `{ idempotencyKey }`.

**Pagination.** `for await (const request of pf.signatureRequests.list({ status: 'completed' }))` walks every page; `.page()` gives one.

**Embedding the signer page.** `embedSigner` frames `signer_url` and adds your origin as `#origin=`. The signer page honors it only for an origin registered for your account, then posts `paperful:loaded` and `paperful:downloaded` to that origin alone, which `embedSigner` passes to your callbacks.

## Python: `paperfulpost`

Managed with `uv`; depends on `httpx` and `attrs`. The generated package is `paperfulpost._generated` (models and low-level endpoint functions); the client returns its model classes.

```python
import os
from pathlib import Path

from paperfulpost import Paperful

pf = Paperful(os.environ["PAPERFUL_KEY"], webhook_secret=os.environ.get("PAPERFUL_WEBHOOK_SECRET"))
request = pf.signature_requests.create(file=Path("agreement.pdf"), signer={"name": "Example Holdings Test Co"})
for item in pf.signature_requests.list(status="completed"):
    print(item.id)
```

`file` takes a `file_` ID or an `https` URL as a `str`, or the PDF itself as bytes, a `pathlib.Path` (any `os.PathLike`), an open binary file or an iterator of bytes; everything but a `str` is streamed in 1 MB chunks. A `str` is always sent to the API as an ID or URL and never opened as a local path, so text from a user cannot name a file on your server. Retries, idempotency keys and pagination behave as in TypeScript. Methods are synchronous. Errors: `PaperfulError`, `PaperfulConnectionError`, `PaperfulWebhookError`.

## Rust: `paperfulpost`

Crate `paperfulpost` in `packages/rust/`, not published to crates.io; depend on it by path (`paperfulpost = { path = "packages/rust" }`). Async on tokio, HTTP by `reqwest` with rustls (no OpenSSL). The request and response types are in `paperfulpost::types`, generated from the spec by typify; each has a `builder()`. Methods take the type or its builder.

```rust
use paperfulpost::{ListSignatureRequests, Paperful, TryStreamExt, Upload, metadata, types};

#[tokio::main]
async fn main() -> Result<(), Box<dyn std::error::Error>> {
    let pf = Paperful::builder(std::env::var("PAPERFUL_KEY")?)
        .webhook_secret(std::env::var("PAPERFUL_WEBHOOK_SECRET")?)
        .build()?;
    let request = pf
        .signature_requests()
        .create_with_upload(
            types::SignatureRequestCreate::builder()
                .signer(types::SignatureRequestCreateSigner::builder().name("Example Holdings Test Co"))
                .metadata(metadata([("ref", "agreement-1")])),
            Upload::from_path("agreement.pdf"),
        )
        .await?;
    let params =
        ListSignatureRequests { status: Some(types::SignatureRequestStatus::Completed), ..Default::default() };
    let mut completed = pf.signature_requests().list(params).stream();
    while let Some(item) = completed.try_next().await? {
        println!("{}", item.id);
    }
    Ok(())
}
```

Builder options: `base_url`, `api_version`, `max_retries` (default 2), `timeout` (60 s), `upload_timeout` (10 min), `webhook_secret` (call again to add a rotated one), `http_client` (your own `reqwest::Client`).

**Uploads stream.** `create_with_upload` takes an `Upload`: `Upload::from_path(path)` (anything `AsRef<Path>`), `Upload::from_bytes(bytes)` or `Upload::from_reader(reader)` (any `tokio::io::AsyncRead`). It is sent as multipart, read in 64 KB chunks as the network takes them. A path or bytes are retried; a reader is sent once, and a failure is returned for you to retry with a new reader and the same idempotency key. `file` in the params is a `file_` ID or an `https` URL; setting it and passing an upload is refused before anything is sent.

**Retries.** As in TypeScript: network failures, 408, 429, 5xx and `idempotency_key_in_use`, with backoff, honoring `Retry-After` up to 30 s, one `Idempotency-Key` per call. Set your own on the handle: `pf.signature_requests().idempotency_key("order-42").create(...)`.

**Pagination.** `list(...)` returns a `Paged`: `.stream()` is a `Stream` of every item across pages, `.page()` one page.

**Lists in params.** A list you leave unset is not sent, so the API applies its default; a list you set is sent as written, so an empty `enabled_events` reaches the API as `[]` and is refused, as from TypeScript and Python. The `"*"` event type (every event type) is the variant `All`: `types::WebhookEndpointCreateEnabledEventsItem::All`.

**Errors.** `paperfulpost::Error`: `Api` (the API's error body, `code` as `ApiErrorCode::Known(types::ErrorErrorCode::...)`), `Connection`, `Upload`, `InvalidParams`, `Decode`, `Webhook`.

**Webhooks.** `pf.webhooks().verify(&raw_body, &headers)` checks the delivery against the client's secrets and returns `WebhookDelivery::Event`, `Doorbell` or, for a shape this version does not know, `Other`. `headers` is an `http::HeaderMap` (axum, hyper, reqwest), a map or a list of pairs. `paperfulpost::webhooks` also has `verify_webhook`, `sign_webhook` and `create_webhook_headers`. A refusal is a `WebhookError`.

**Keys and secrets.** The API key, webhook secrets and the `signer_url`, `pdf_url` and `secret` fields of responses are `SecretText`, whose `Debug` output is redacted; read one with `expose_secret()`.
