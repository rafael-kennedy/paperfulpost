# Quickstart

Steps to a finished test-mode signature request. Test keys (`pfp_test_...`) never print, mail or charge.

## 1. Get a test key

Hosted test keys arrive with launch. Until then, use the local stack from the repository: `pnpm setup:local && pnpm db:seed` prints a seeded test key, then `pnpm dev` starts the API on `http://localhost:8787`. Set it:

```bash
export PAPERFUL_KEY=pfp_test_...
export PAPERFUL_API_URL=http://localhost:8787
```

## 2. Create a request with curl

```bash
curl $PAPERFUL_API_URL/v1/signature_requests -u "$PAPERFUL_KEY:" \
  -H "Idempotency-Key: $(uuidgen)" \
  -F file=@agreement.pdf \
  -F "signer[name]=Example Holdings Test Co" \
  -F "metadata[ref]=agreement-1"
```

The response has `status: "awaiting_signer"`, the `price`, and `signer_url` and `pdf_url` (shown once). Put `{{sign}}` in the PDF where the signer signs, or leave it out and a signature page is appended.

## 3. The same call with an SDK

TypeScript (`npm install paperfulpost`):

```ts
import { createPaperful } from 'paperfulpost';
import { uploadFromPath } from 'paperfulpost/node';

const pf = createPaperful(process.env.PAPERFUL_KEY!, { baseURL: process.env.PAPERFUL_API_URL });
const request = await pf.signatureRequests.create({
  file: uploadFromPath('agreement.pdf'),
  signer: { name: 'Example Holdings Test Co' },
  metadata: { ref: 'agreement-1' },
});
```

Python (`pip install paperfulpost`):

```python
import os
from pathlib import Path

from paperfulpost import Paperful

pf = Paperful(os.environ["PAPERFUL_KEY"], base_url=os.environ["PAPERFUL_API_URL"])
request = pf.signature_requests.create(
    file=Path("agreement.pdf"),
    signer={"name": "Example Holdings Test Co"},
    metadata={"ref": "agreement-1"},
)
```

Rust (`cargo add paperfulpost`; inside an async function returning a `Result`):

```rust
use paperfulpost::{Paperful, Upload, metadata, types};

let pf = Paperful::builder(std::env::var("PAPERFUL_KEY")?).base_url(std::env::var("PAPERFUL_API_URL")?).build()?;
let request = pf
    .signature_requests()
    .create_with_upload(
        types::SignatureRequestCreate::builder()
            .signer(types::SignatureRequestCreateSigner::builder().name("Example Holdings Test Co"))
            .metadata(metadata([("ref", "agreement-1")])),
        Upload::from_path("agreement.pdf"),
    )
    .await?;
```

## 4. Finish it in test mode

```ts
await pf.testHelpers.signatureRequests.advance(request.id, { status: 'completed', outcome: 'signed' });
```

Every status and outcome is reachable this way, firing the same events a real request would.

## 5. Hear about it

Webhooks need a public URL. Without one, listen from your machine with the [CLI](/guides/cli):

```bash
npx paperfulpost@0.1.0 login
npx paperfulpost@0.1.0 listen --forward-to http://localhost:3000/webhooks/paperful
```

`listen` prints a local signing secret. Put it in your handler (here as `PAPERFUL_LOCAL_SECRET`), which verifies each delivery. If the variable is unset, the client's `webhookSecret` is used, and with neither the delivery is refused:

```ts
const event = await pf.webhooks.verify(rawBody, headers, { secret: process.env.PAPERFUL_LOCAL_SECRET });
if (event.type === 'signature_request.completed') { /* event.data.object.result */ }
```

Fire events on demand with `npx paperfulpost@0.1.0 trigger signature_request.completed`. See [webhooks](/guides/webhooks) and [CLI](/guides/cli).
