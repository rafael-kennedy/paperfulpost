// One example per operation for the reference pages: curl, TypeScript and
// Python, using the SDKs in this repository. render-reference-docs.ts fails
// (and its test with it) when a route has no entry here, so a new route
// cannot ship undocumented. Synthetic names only.
export type DocsExample = { readonly curl: string; readonly typescript: string; readonly python: string };

const AUTH = '-u "$PAPERFUL_KEY:"';
const JSON_HEADER = '-H "Content-Type: application/json"';
const KEY_HEADER = '-H "Idempotency-Key: $(uuidgen)"';
const URL_BASE = 'https://api.paperfulpost.com';

function get(path: string): string {
  return `curl ${URL_BASE}${path} ${AUTH}`;
}

function post(path: string, body?: string): string {
  const payload = body === undefined ? '' : ` \\\n  ${JSON_HEADER} \\\n  -d '${body}'`;
  return `curl -X POST ${URL_BASE}${path} ${AUTH} \\\n  ${KEY_HEADER}${payload}`;
}

export const DOCS_EXAMPLES: Readonly<Record<string, DocsExample>> = {
  createSignatureRequest: {
    curl: `curl ${URL_BASE}/v1/signature_requests ${AUTH} \\\n  ${KEY_HEADER} \\\n  -F file=@agreement.pdf \\\n  -F "signer[name]=Example Holdings Test Co" \\\n  -F "metadata[ref]=agreement-1"`,
    typescript: `import { createPaperful } from 'paperful';\nimport { uploadFromPath } from 'paperful/node';\n\nconst pf = createPaperful(process.env.PAPERFUL_KEY!);\nconst request = await pf.signatureRequests.create({\n  file: uploadFromPath('agreement.pdf'), // streamed, never read whole\n  signer: { name: 'Example Holdings Test Co' },\n  metadata: { ref: 'agreement-1' },\n});`,
    python: `import os\nfrom pathlib import Path\n\nfrom paperful import Paperful\n\npf = Paperful(os.environ["PAPERFUL_KEY"])\nrequest = pf.signature_requests.create(\n    file=Path("agreement.pdf"),  # streamed, never read whole\n    signer={"name": "Example Holdings Test Co"},\n    metadata={"ref": "agreement-1"},\n)`,
  },
  listSignatureRequests: {
    curl: get('/v1/signature_requests?status=completed&limit=20'),
    typescript: `for await (const request of pf.signatureRequests.list({ status: 'completed' })) {\n  console.log(request.id);\n}`,
    python: `for request in pf.signature_requests.list(status="completed"):\n    print(request.id)`,
  },
  retrieveSignatureRequest: {
    curl: get('/v1/signature_requests/sr_2MqT8wY4hFz'),
    typescript: `const request = await pf.signatureRequests.retrieve('sr_2MqT8wY4hFz');`,
    python: `request = pf.signature_requests.retrieve("sr_2MqT8wY4hFz")`,
  },
  cancelSignatureRequest: {
    curl: post('/v1/signature_requests/sr_2MqT8wY4hFz/cancel'),
    typescript: `await pf.signatureRequests.cancel('sr_2MqT8wY4hFz');`,
    python: `pf.signature_requests.cancel("sr_2MqT8wY4hFz")`,
  },
  createSignerLink: {
    curl: post('/v1/signature_requests/sr_2MqT8wY4hFz/signer_link'),
    typescript: `const request = await pf.signatureRequests.issueSignerLink('sr_2MqT8wY4hFz');`,
    python: `request = pf.signature_requests.issue_signer_link("sr_2MqT8wY4hFz")`,
  },
  deleteSignatureRequestData: {
    curl: post('/v1/signature_requests/sr_2MqT8wY4hFz/delete_data'),
    typescript: `await pf.signatureRequests.deleteData('sr_2MqT8wY4hFz');`,
    python: `pf.signature_requests.delete_data("sr_2MqT8wY4hFz")`,
  },
  updateSignatureRequestMetadata: {
    curl: post('/v1/signature_requests/sr_2MqT8wY4hFz/metadata', '{"metadata":{"stage":"filed"}}'),
    typescript: `await pf.signatureRequests.updateMetadata('sr_2MqT8wY4hFz', { stage: 'filed' });`,
    python: `pf.signature_requests.update_metadata("sr_2MqT8wY4hFz", {"stage": "filed"})`,
  },
  extendOriginal: {
    curl: post('/v1/signature_requests/sr_2MqT8wY4hFz/extend_original'),
    typescript: '// Not in the SDK yet: the API answers not_available_yet.',
    python: '# Not in the SDK yet: the API answers not_available_yet.',
  },
  releaseOriginal: {
    curl: post('/v1/signature_requests/sr_2MqT8wY4hFz/release_original'),
    typescript: '// Not in the SDK yet: the API answers not_available_yet.',
    python: '# Not in the SDK yet: the API answers not_available_yet.',
  },
  advanceTestSignatureRequest: {
    curl: post('/v1/test_helpers/signature_requests/sr_2MqT8wY4hFz/advance', '{"status":"completed","outcome":"signed"}'),
    typescript: `await pf.testHelpers.signatureRequests.advance('sr_2MqT8wY4hFz', { status: 'completed', outcome: 'signed' });`,
    python: `pf.test_helpers.signature_requests.advance("sr_2MqT8wY4hFz", status="completed", outcome="signed")`,
  },
  createQuote: {
    curl: post('/v1/quotes', '{"page_count":3,"signer":{"name":"Example Holdings Test Co"}}'),
    typescript: `const quote = await pf.quotes.create({ page_count: 3, signer: { name: 'Example Holdings Test Co' } });`,
    python: `quote = pf.quotes.create(page_count=3, signer={"name": "Example Holdings Test Co"})`,
  },
  createFile: {
    curl: `curl ${URL_BASE}/v1/files ${AUTH} \\\n  ${KEY_HEADER} \\\n  -F file=@agreement.pdf`,
    typescript: `const file = await pf.files.create({ file: uploadFromPath('agreement.pdf') });`,
    python: `file = pf.files.create(file=Path("agreement.pdf"))`,
  },
  retrieveFile: {
    curl: get('/v1/files/file_9xKc2Lp'),
    typescript: `const file = await pf.files.retrieve('file_9xKc2Lp');`,
    python: `file = pf.files.retrieve("file_9xKc2Lp")`,
  },
  createWebhookEndpoint: {
    curl: post('/v1/webhook_endpoints', '{"url":"https://hooks.example-receiver.net/paperful","enabled_events":["signature_request.completed"]}'),
    typescript: `const endpoint = await pf.webhookEndpoints.create({\n  url: 'https://hooks.example-receiver.net/paperful',\n  enabled_events: ['signature_request.completed'],\n});\n// endpoint.secret is shown once.`,
    python: `endpoint = pf.webhook_endpoints.create(\n    url="https://hooks.example-receiver.net/paperful",\n    enabled_events=["signature_request.completed"],\n)\n# endpoint.secret is shown once.`,
  },
  listWebhookEndpoints: {
    curl: get('/v1/webhook_endpoints'),
    typescript: `for await (const endpoint of pf.webhookEndpoints.list()) console.log(endpoint.id);`,
    python: `for endpoint in pf.webhook_endpoints.list():\n    print(endpoint.id)`,
  },
  retrieveWebhookEndpoint: {
    curl: get('/v1/webhook_endpoints/we_2MqT8wY4hFz'),
    typescript: `const endpoint = await pf.webhookEndpoints.retrieve('we_2MqT8wY4hFz');`,
    python: `endpoint = pf.webhook_endpoints.retrieve("we_2MqT8wY4hFz")`,
  },
  updateWebhookEndpoint: {
    curl: post('/v1/webhook_endpoints/we_2MqT8wY4hFz', '{"enabled_events":["*"]}'),
    typescript: `await pf.webhookEndpoints.update('we_2MqT8wY4hFz', { enabled_events: ['*'] });`,
    python: `pf.webhook_endpoints.update("we_2MqT8wY4hFz", enabled_events=["*"])`,
  },
  deleteWebhookEndpoint: {
    curl: `curl -X DELETE ${URL_BASE}/v1/webhook_endpoints/we_2MqT8wY4hFz ${AUTH}`,
    typescript: `await pf.webhookEndpoints.delete('we_2MqT8wY4hFz');`,
    python: `pf.webhook_endpoints.delete("we_2MqT8wY4hFz")`,
  },
  listEvents: {
    curl: get('/v1/events?starting_after=evt_2MqT8wY4hFz'),
    typescript: `for await (const event of pf.events.list({ starting_after: lastSeen })) {\n  console.log(event.type);\n}`,
    python: `for event in pf.events.list(starting_after=last_seen):\n    print(event.type_)`,
  },
  retrieveEvent: {
    curl: get('/v1/events/evt_2MqT8wY4hFz'),
    typescript: `const event = await pf.events.retrieve('evt_2MqT8wY4hFz');`,
    python: `event = pf.events.retrieve("evt_2MqT8wY4hFz")`,
  },
  resendEvent: {
    curl: post('/v1/events/evt_2MqT8wY4hFz/resend'),
    typescript: `await pf.events.resend('evt_2MqT8wY4hFz');`,
    python: `pf.events.resend("evt_2MqT8wY4hFz")`,
  },
  retrieveBalance: {
    curl: get('/v1/balance'),
    typescript: `const balance = await pf.balance.retrieve();`,
    python: `balance = pf.retrieve_balance()`,
  },
  listRequestLogs: {
    curl: get('/v1/request_logs?limit=20'),
    typescript: `for await (const log of pf.requestLogs.list()) console.log(log.method, log.path, log.status);`,
    python: `for log in pf.request_logs.list():\n    print(log.method, log.path, log.status)`,
  },
};
