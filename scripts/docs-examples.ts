// One example per operation for the reference pages: curl, TypeScript,
// Python and Rust, using the SDKs in this repository. render-reference-docs.ts fails
// (and its test with it) when a route has no entry here, so a new route
// cannot ship undocumented. Synthetic names only.
export type DocsExample = { readonly curl: string; readonly typescript: string; readonly python: string; readonly rust: string };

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
    typescript: `import { createPaperful } from 'paperfulpost';\nimport { uploadFromPath } from 'paperfulpost/node';\n\nconst pf = createPaperful(process.env.PAPERFUL_KEY!);\nconst request = await pf.signatureRequests.create({\n  file: uploadFromPath('agreement.pdf'), // streamed, never read whole\n  signer: { name: 'Example Holdings Test Co' },\n  metadata: { ref: 'agreement-1' },\n});`,
    python: `import os\nfrom pathlib import Path\n\nfrom paperfulpost import Paperful\n\npf = Paperful(os.environ["PAPERFUL_KEY"])\nrequest = pf.signature_requests.create(\n    file=Path("agreement.pdf"),  # streamed, never read whole\n    signer={"name": "Example Holdings Test Co"},\n    metadata={"ref": "agreement-1"},\n)`,
    rust: `use paperfulpost::{Paperful, Upload, metadata, types};

let pf = Paperful::new(std::env::var("PAPERFUL_KEY")?)?;
let request = pf
    .signature_requests()
    .create_with_upload(
        types::SignatureRequestCreate::builder()
            .signer(types::SignatureRequestCreateSigner::builder().name("Example Holdings Test Co"))
            .metadata(metadata([("ref", "agreement-1")])),
        Upload::from_path("agreement.pdf"), // streamed, never read whole
    )
    .await?;`,
  },
  listSignatureRequests: {
    curl: get('/v1/signature_requests?status=completed&limit=20'),
    typescript: `for await (const request of pf.signatureRequests.list({ status: 'completed' })) {\n  console.log(request.id);\n}`,
    python: `for request in pf.signature_requests.list(status="completed"):\n    print(request.id)`,
    rust: `use paperfulpost::{ListSignatureRequests, TryStreamExt, types::SignatureRequestStatus};

let params = ListSignatureRequests { status: Some(SignatureRequestStatus::Completed), ..Default::default() };
let mut requests = pf.signature_requests().list(params).stream();
while let Some(request) = requests.try_next().await? {
    println!("{}", request.id);
}`,
  },
  retrieveSignatureRequest: {
    curl: get('/v1/signature_requests/sr_2MqT8wY4hFz'),
    typescript: `const request = await pf.signatureRequests.retrieve('sr_2MqT8wY4hFz');`,
    python: `request = pf.signature_requests.retrieve("sr_2MqT8wY4hFz")`,
    rust: `let request = pf.signature_requests().retrieve("sr_2MqT8wY4hFz").await?;`,
  },
  cancelSignatureRequest: {
    curl: post('/v1/signature_requests/sr_2MqT8wY4hFz/cancel'),
    typescript: `await pf.signatureRequests.cancel('sr_2MqT8wY4hFz');`,
    python: `pf.signature_requests.cancel("sr_2MqT8wY4hFz")`,
    rust: `pf.signature_requests().cancel("sr_2MqT8wY4hFz").await?;`,
  },
  createSignerLink: {
    curl: post('/v1/signature_requests/sr_2MqT8wY4hFz/signer_link'),
    typescript: `const request = await pf.signatureRequests.issueSignerLink('sr_2MqT8wY4hFz');`,
    python: `request = pf.signature_requests.issue_signer_link("sr_2MqT8wY4hFz")`,
    rust: `let request = pf.signature_requests().issue_signer_link("sr_2MqT8wY4hFz").await?;`,
  },
  deleteSignatureRequestData: {
    curl: post('/v1/signature_requests/sr_2MqT8wY4hFz/delete_data'),
    typescript: `await pf.signatureRequests.deleteData('sr_2MqT8wY4hFz');`,
    python: `pf.signature_requests.delete_data("sr_2MqT8wY4hFz")`,
    rust: `pf.signature_requests().delete_data("sr_2MqT8wY4hFz").await?;`,
  },
  updateSignatureRequestMetadata: {
    curl: post('/v1/signature_requests/sr_2MqT8wY4hFz/metadata', '{"metadata":{"stage":"filed"}}'),
    typescript: `await pf.signatureRequests.updateMetadata('sr_2MqT8wY4hFz', { stage: 'filed' });`,
    python: `pf.signature_requests.update_metadata("sr_2MqT8wY4hFz", {"stage": "filed"})`,
    rust: `pf.signature_requests().update_metadata("sr_2MqT8wY4hFz", paperfulpost::metadata([("stage", "filed")])).await?;`,
  },
  retrieveCustodyTimeline: {
    curl: get('/v1/signature_requests/sr_2MqT8wY4hFz/custody_events'),
    typescript: `const timeline = await pf.signatureRequests.custodyTimeline('sr_2MqT8wY4hFz');`,
    python: `timeline = pf.signature_requests.custody_timeline("sr_2MqT8wY4hFz")`,
    rust: `let timeline = pf.signature_requests().custody_timeline("sr_2MqT8wY4hFz").await?;`,
  },
  extendOriginal: {
    curl: post('/v1/signature_requests/sr_2MqT8wY4hFz/extend_original', '{"hold_days":365}'),
    typescript: `await pf.signatureRequests.extendOriginal('sr_2MqT8wY4hFz', { hold_days: 365 });`,
    python: `pf.signature_requests.extend_original("sr_2MqT8wY4hFz", hold_days=365)`,
    rust: `use paperfulpost::types::OriginalExtend;

pf.signature_requests()
    .extend_original("sr_2MqT8wY4hFz", OriginalExtend::builder().hold_days(365))
    .await?;`,
  },
  releaseOriginal: {
    curl: post('/v1/signature_requests/sr_2MqT8wY4hFz/release_original', '{"to":{"name":"Avery Quinn","line1":"100 Example St","city":"Springfield","state":"IL","postal_code":"62701"}}'),
    typescript: `await pf.signatureRequests.releaseOriginal('sr_2MqT8wY4hFz', {
  to: { name: 'Avery Quinn', line1: '100 Example St', city: 'Springfield', state: 'IL', postal_code: '62701' },
});`,
    python: `pf.signature_requests.release_original(
    "sr_2MqT8wY4hFz",
    to={"name": "Avery Quinn", "line1": "100 Example St", "city": "Springfield", "state": "IL", "postal_code": "62701"},
)`,
    rust: `use paperfulpost::types::{OriginalRelease, OriginalReleaseTo};

let to = OriginalReleaseTo::builder()
    .name("Avery Quinn")
    .line1("100 Example St")
    .city("Springfield")
    .state("IL")
    .postal_code("62701");
pf.signature_requests()
    .release_original("sr_2MqT8wY4hFz", OriginalRelease::builder().to(to))
    .await?;`,
  },
  advanceTestSignatureRequest: {
    curl: post('/v1/test_helpers/signature_requests/sr_2MqT8wY4hFz/advance', '{"status":"completed","outcome":"signed"}'),
    typescript: `await pf.testHelpers.signatureRequests.advance('sr_2MqT8wY4hFz', { status: 'completed', outcome: 'signed' });`,
    python: `pf.test_helpers.signature_requests.advance("sr_2MqT8wY4hFz", status="completed", outcome="signed")`,
    rust: `use paperfulpost::types::{SignatureRequestAdvance, SignatureRequestAdvanceOutcome, SignatureRequestAdvanceStatus};

pf.test_helpers()
    .signature_requests()
    .advance(
        "sr_2MqT8wY4hFz",
        SignatureRequestAdvance::builder()
            .status(SignatureRequestAdvanceStatus::Completed)
            .outcome(SignatureRequestAdvanceOutcome::Signed),
    )
    .await?;`,
  },
  createQuote: {
    curl: post('/v1/quotes', '{"page_count":3,"signer":{"name":"Example Holdings Test Co"}}'),
    typescript: `const quote = await pf.quotes.create({ page_count: 3, signer: { name: 'Example Holdings Test Co' } });`,
    python: `quote = pf.quotes.create(page_count=3, signer={"name": "Example Holdings Test Co"})`,
    rust: `use paperfulpost::types::{QuoteCreate, QuoteCreatePageCount, QuoteCreateSigner};

let quote = pf
    .quotes()
    .create(
        QuoteCreate::builder()
            .page_count(QuoteCreatePageCount::Number(3.0))
            .signer(QuoteCreateSigner::builder().name("Example Holdings Test Co")),
    )
    .await?;`,
  },
  createFile: {
    curl: `curl ${URL_BASE}/v1/files ${AUTH} \\\n  ${KEY_HEADER} \\\n  -F file=@agreement.pdf`,
    typescript: `const file = await pf.files.create({ file: uploadFromPath('agreement.pdf') });`,
    python: `file = pf.files.create(file=Path("agreement.pdf"))`,
    rust: `let file = pf.files().create_with_upload(Default::default(), paperfulpost::Upload::from_path("agreement.pdf")).await?;`,
  },
  retrieveFile: {
    curl: get('/v1/files/file_9xKc2Lp'),
    typescript: `const file = await pf.files.retrieve('file_9xKc2Lp');`,
    python: `file = pf.files.retrieve("file_9xKc2Lp")`,
    rust: `let file = pf.files().retrieve("file_9xKc2Lp").await?;`,
  },
  createWebhookEndpoint: {
    curl: post('/v1/webhook_endpoints', '{"url":"https://hooks.example-receiver.net/paperful","enabled_events":["signature_request.completed"]}'),
    typescript: `const endpoint = await pf.webhookEndpoints.create({\n  url: 'https://hooks.example-receiver.net/paperful',\n  enabled_events: ['signature_request.completed'],\n});\n// endpoint.secret is shown once.`,
    python: `endpoint = pf.webhook_endpoints.create(\n    url="https://hooks.example-receiver.net/paperful",\n    enabled_events=["signature_request.completed"],\n)\n# endpoint.secret is shown once.`,
    rust: `use paperfulpost::types::WebhookEndpointCreate;

let endpoint = pf
    .webhook_endpoints()
    .create(
        WebhookEndpointCreate::builder()
            .url("https://hooks.example-receiver.net/paperful".to_owned())
            .enabled_events(vec!["signature_request.completed".parse()?]),
    )
    .await?;
// endpoint.secret is shown once.`,
  },
  listWebhookEndpoints: {
    curl: get('/v1/webhook_endpoints'),
    typescript: `for await (const endpoint of pf.webhookEndpoints.list()) console.log(endpoint.id);`,
    python: `for endpoint in pf.webhook_endpoints.list():\n    print(endpoint.id)`,
    rust: `use paperfulpost::TryStreamExt;

let mut endpoints = pf.webhook_endpoints().list(Default::default()).stream();
while let Some(endpoint) = endpoints.try_next().await? {
    println!("{}", endpoint.id);
}`,
  },
  retrieveWebhookEndpoint: {
    curl: get('/v1/webhook_endpoints/we_2MqT8wY4hFz'),
    typescript: `const endpoint = await pf.webhookEndpoints.retrieve('we_2MqT8wY4hFz');`,
    python: `endpoint = pf.webhook_endpoints.retrieve("we_2MqT8wY4hFz")`,
    rust: `let endpoint = pf.webhook_endpoints().retrieve("we_2MqT8wY4hFz").await?;`,
  },
  updateWebhookEndpoint: {
    curl: post('/v1/webhook_endpoints/we_2MqT8wY4hFz', '{"enabled_events":["*"]}'),
    typescript: `await pf.webhookEndpoints.update('we_2MqT8wY4hFz', { enabled_events: ['*'] });`,
    python: `pf.webhook_endpoints.update("we_2MqT8wY4hFz", enabled_events=["*"])`,
    rust: `use paperfulpost::types::{WebhookEndpointUpdate, WebhookEndpointUpdateEnabledEventsItem};

// All is "*", every event type.
let params = WebhookEndpointUpdate::builder().enabled_events(vec![WebhookEndpointUpdateEnabledEventsItem::All]);
pf.webhook_endpoints().update("we_2MqT8wY4hFz", params).await?;`,
  },
  deleteWebhookEndpoint: {
    curl: `curl -X DELETE ${URL_BASE}/v1/webhook_endpoints/we_2MqT8wY4hFz ${AUTH}`,
    typescript: `await pf.webhookEndpoints.delete('we_2MqT8wY4hFz');`,
    python: `pf.webhook_endpoints.delete("we_2MqT8wY4hFz")`,
    rust: `pf.webhook_endpoints().delete("we_2MqT8wY4hFz").await?;`,
  },
  listEvents: {
    curl: get('/v1/events?starting_after=evt_2MqT8wY4hFz'),
    typescript: `for await (const event of pf.events.list({ starting_after: lastSeen })) {\n  console.log(event.type);\n}`,
    python: `for event in pf.events.list(starting_after=last_seen):\n    print(event.type_)`,
    rust: `use paperfulpost::TryStreamExt;

let params = paperfulpost::ListParams { starting_after: Some(last_seen), ..Default::default() };
let mut events = pf.events().list(params).stream();
while let Some(event) = events.try_next().await? {
    println!("{}", event.type_);
}`,
  },
  retrieveEvent: {
    curl: get('/v1/events/evt_2MqT8wY4hFz'),
    typescript: `const event = await pf.events.retrieve('evt_2MqT8wY4hFz');`,
    python: `event = pf.events.retrieve("evt_2MqT8wY4hFz")`,
    rust: `let event = pf.events().retrieve("evt_2MqT8wY4hFz").await?;`,
  },
  resendEvent: {
    curl: post('/v1/events/evt_2MqT8wY4hFz/resend'),
    typescript: `await pf.events.resend('evt_2MqT8wY4hFz');`,
    python: `pf.events.resend("evt_2MqT8wY4hFz")`,
    rust: `pf.events().resend("evt_2MqT8wY4hFz").await?;`,
  },
  retrieveBalance: {
    curl: get('/v1/balance'),
    typescript: `const balance = await pf.balance.retrieve();`,
    python: `balance = pf.retrieve_balance()`,
    rust: `let balance = pf.balance().retrieve().await?;`,
  },
  listRequestLogs: {
    curl: get('/v1/request_logs?limit=20'),
    typescript: `for await (const log of pf.requestLogs.list()) console.log(log.method, log.path, log.status);`,
    python: `for log in pf.request_logs.list():\n    print(log.method, log.path, log.status)`,
    rust: `use paperfulpost::TryStreamExt;

let mut logs = pf.request_logs().list(Default::default()).stream();
while let Some(log) = logs.try_next().await? {
    println!("{} {} {}", log.method, log.path, log.status);
}`,
  },
};
