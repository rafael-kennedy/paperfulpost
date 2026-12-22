# paperfulpost

TypeScript SDK and CLI for the paperfulpost API: send a PDF to a person, have them sign it on paper, and follow it to the result.

```sh
npm install paperfulpost
```

Node 22 or later, Workers or Deno. No runtime dependencies. API keys belong on a server, not in browser code.

## SDK

```ts
import { createPaperful } from 'paperfulpost';
import { uploadFromPath } from 'paperfulpost/node';

const pf = createPaperful(process.env.PAPERFUL_KEY!);
const request = await pf.signatureRequests.create({
  file: uploadFromPath('agreement.pdf'),
  signer: { name: 'Example Holdings Test Co' },
});
console.log(request.signer_url); // shown once: give it to the signer
```

Test keys (`pfp_test_...`) never print, mail or charge. Finish a test request with `pf.testHelpers.signatureRequests.advance(request.id, { status: 'completed', outcome: 'signed' })`.

| Import | Contents |
| --- | --- |
| `paperfulpost` | `createPaperful(apiKey, options)` and the resources |
| `paperfulpost/errors` | `PaperfulError`, `PaperfulConnectionError`, `PaperfulWebhookError` |
| `paperfulpost/webhooks` | `verifyWebhook`, `signWebhook`, `createWebhookHeaders` |
| `paperfulpost/node` | `uploadFromPath(path)` |
| `paperfulpost/embed` | `embedSigner(...)`, for the browser |
| `paperfulpost/api-types` | types generated from the OpenAPI spec |

## CLI

Test keys only.

```sh
npx paperfulpost@0.1.0 login
npx paperfulpost@0.1.0 listen --forward-to http://localhost:3000/webhooks/paperful
npx paperfulpost@0.1.0 trigger signature_request.completed
```

## Docs

Full documentation: https://app.paperfulpost.com/docs (for agents: https://app.paperfulpost.com/docs/llms.txt).

## License

MIT
