//! The API's resources, named as the TypeScript and Python SDKs name them.
//! Each handle is made per call (`pf.signature_requests()`), so
//! `.idempotency_key(...)` on it applies to the one call that follows.
//! Every params argument takes the generated type or its builder
//! (`types::SignatureRequestCreate::builder()...`).
use std::fmt::Display;
use std::sync::Arc;

use reqwest::Method;
use serde::Serialize;
use serde_json::Value;

use crate::error::Error;
use crate::multipart::flatten_fields;
use crate::pagination::{Listed, Paged};
use crate::transport::{Call, CallBody, Transport};
use crate::types;
use crate::upload::Upload;

/// Metadata from key and value pairs: `metadata([("ref", "agreement-1")])`.
pub fn metadata<K: Into<String>, V: Into<Value>>(pairs: impl IntoIterator<Item = (K, V)>) -> types::Metadata {
    types::Metadata(pairs.into_iter().map(|(key, value)| (key.into(), value.into())).collect())
}

/// Paging parameters for every list.
#[derive(Debug, Clone, Default)]
pub struct ListParams {
    pub limit: Option<u32>,
    pub starting_after: Option<String>,
    pub ending_before: Option<String>,
}

/// Filters for listing signature requests. `created_gte` and the others
/// are ISO 8601 times; `metadata` filters on top-level string values.
#[derive(Debug, Clone, Default)]
pub struct ListSignatureRequests {
    pub limit: Option<u32>,
    pub starting_after: Option<String>,
    pub ending_before: Option<String>,
    pub status: Option<types::SignatureRequestStatus>,
    pub created_gte: Option<String>,
    pub created_lte: Option<String>,
    pub updated_gte: Option<String>,
    pub metadata: Vec<(String, String)>,
}

impl ListParams {
    fn to_query(&self) -> Vec<(String, String)> {
        let mut query = Vec::new();
        if let Some(limit) = self.limit {
            query.push(("limit".to_owned(), limit.to_string()));
        }
        if let Some(before) = &self.ending_before {
            query.push(("ending_before".to_owned(), before.clone()));
        }
        query
    }
}

impl ListSignatureRequests {
    fn to_query(&self) -> Vec<(String, String)> {
        let paging = ListParams { limit: self.limit, starting_after: None, ending_before: self.ending_before.clone() };
        let mut query = paging.to_query();
        let filters = [
            ("status", self.status.map(|status| status.to_string())),
            ("created[gte]", self.created_gte.clone()),
            ("created[lte]", self.created_lte.clone()),
            ("updated[gte]", self.updated_gte.clone()),
        ];
        query.extend(filters.into_iter().filter_map(|(name, value)| value.map(|value| (name.to_owned(), value))));
        query.extend(self.metadata.iter().map(|(key, value)| (format!("metadata[{key}]"), value.clone())));
        query
    }
}

impl Listed for types::SignatureRequest {
    fn list_id(&self) -> &str {
        &self.id
    }
}

impl Listed for types::WebhookEndpoint {
    fn list_id(&self) -> &str {
        &self.id
    }
}

impl Listed for types::Event {
    fn list_id(&self) -> &str {
        &self.id
    }
}

impl Listed for types::RequestLog {
    fn list_id(&self) -> &str {
        &self.id
    }
}

fn into_params<T, P>(params: P) -> Result<T, Error>
where
    P: TryInto<T>,
    P::Error: Display,
{
    params.try_into().map_err(|error| Error::InvalidParams(error.to_string()))
}

fn to_json(params: &impl Serialize) -> Result<Value, Error> {
    serde_json::to_value(params).map_err(Error::Decode)
}

// A create with the PDF itself: the params as bracket-path fields, then
// the file part. `file` in the params is an ID or URL, so both at once is
// refused before anything is sent.
fn upload_call<'a>(segments: &[&'a str], params: &impl Serialize, upload: &'a Upload) -> Result<Call<'a>, Error> {
    let json = to_json(params)?;
    if json.get("file").is_some_and(|file| !file.is_null()) {
        return Err(Error::InvalidParams("pass file (an ID or URL) or an upload, not both".to_owned()));
    }
    let mut fields = Vec::new();
    flatten_fields(&json, "", &mut fields);
    let mut call = Call::new(Method::POST, segments);
    call.body = CallBody::Upload { fields, upload };
    Ok(call)
}

fn json_call<'a>(method: Method, segments: &[&'a str], params: &impl Serialize) -> Result<Call<'a>, Error> {
    let mut call = Call::new(method, segments);
    call.body = CallBody::Json(to_json(params)?);
    Ok(call)
}

// What every handle holds: the shared transport and, if the caller set
// one, the Idempotency-Key for its call.
#[derive(Clone)]
struct Handle {
    transport: Arc<Transport>,
    idempotency_key: Option<String>,
}

impl Handle {
    async fn send<T: serde::de::DeserializeOwned>(&self, mut call: Call<'_>) -> Result<T, Error> {
        call.idempotency_key.clone_from(&self.idempotency_key);
        self.transport.send(call).await
    }
}

pub struct SignatureRequests(Handle);

impl SignatureRequests {
    pub(crate) fn new(transport: Arc<Transport>) -> Self {
        Self(Handle { transport, idempotency_key: None })
    }

    /// Your own Idempotency-Key for the call made on this handle (by
    /// default each call gets a random one, reused across its retries).
    #[must_use]
    pub fn idempotency_key(self, key: impl Into<String>) -> Self {
        Self(Handle { idempotency_key: Some(key.into()), ..self.0 })
    }
}

impl std::fmt::Debug for SignatureRequests {
    fn fmt(&self, formatter: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        formatter.write_str("SignatureRequests")
    }
}

pub struct Quotes(Handle);

impl Quotes {
    pub(crate) fn new(transport: Arc<Transport>) -> Self {
        Self(Handle { transport, idempotency_key: None })
    }

    /// Your own Idempotency-Key for the call made on this handle (by
    /// default each call gets a random one, reused across its retries).
    #[must_use]
    pub fn idempotency_key(self, key: impl Into<String>) -> Self {
        Self(Handle { idempotency_key: Some(key.into()), ..self.0 })
    }
}

impl std::fmt::Debug for Quotes {
    fn fmt(&self, formatter: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        formatter.write_str("Quotes")
    }
}

pub struct Files(Handle);

impl Files {
    pub(crate) fn new(transport: Arc<Transport>) -> Self {
        Self(Handle { transport, idempotency_key: None })
    }

    /// Your own Idempotency-Key for the call made on this handle (by
    /// default each call gets a random one, reused across its retries).
    #[must_use]
    pub fn idempotency_key(self, key: impl Into<String>) -> Self {
        Self(Handle { idempotency_key: Some(key.into()), ..self.0 })
    }
}

impl std::fmt::Debug for Files {
    fn fmt(&self, formatter: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        formatter.write_str("Files")
    }
}

pub struct WebhookEndpoints(Handle);

impl WebhookEndpoints {
    pub(crate) fn new(transport: Arc<Transport>) -> Self {
        Self(Handle { transport, idempotency_key: None })
    }

    /// Your own Idempotency-Key for the call made on this handle (by
    /// default each call gets a random one, reused across its retries).
    #[must_use]
    pub fn idempotency_key(self, key: impl Into<String>) -> Self {
        Self(Handle { idempotency_key: Some(key.into()), ..self.0 })
    }
}

impl std::fmt::Debug for WebhookEndpoints {
    fn fmt(&self, formatter: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        formatter.write_str("WebhookEndpoints")
    }
}

pub struct Events(Handle);

impl Events {
    pub(crate) fn new(transport: Arc<Transport>) -> Self {
        Self(Handle { transport, idempotency_key: None })
    }

    /// Your own Idempotency-Key for the call made on this handle (by
    /// default each call gets a random one, reused across its retries).
    #[must_use]
    pub fn idempotency_key(self, key: impl Into<String>) -> Self {
        Self(Handle { idempotency_key: Some(key.into()), ..self.0 })
    }
}

impl std::fmt::Debug for Events {
    fn fmt(&self, formatter: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        formatter.write_str("Events")
    }
}

pub struct TestHelperSignatureRequests(Handle);

impl TestHelperSignatureRequests {
    pub(crate) fn new(transport: Arc<Transport>) -> Self {
        Self(Handle { transport, idempotency_key: None })
    }

    /// Your own Idempotency-Key for the call made on this handle (by
    /// default each call gets a random one, reused across its retries).
    #[must_use]
    pub fn idempotency_key(self, key: impl Into<String>) -> Self {
        Self(Handle { idempotency_key: Some(key.into()), ..self.0 })
    }
}

impl std::fmt::Debug for TestHelperSignatureRequests {
    fn fmt(&self, formatter: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        formatter.write_str("TestHelperSignatureRequests")
    }
}

pub struct Balances(Handle);

impl Balances {
    pub(crate) fn new(transport: Arc<Transport>) -> Self {
        Self(Handle { transport, idempotency_key: None })
    }
}

impl std::fmt::Debug for Balances {
    fn fmt(&self, formatter: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        formatter.write_str("Balances")
    }
}

pub struct RequestLogs(Handle);

impl RequestLogs {
    pub(crate) fn new(transport: Arc<Transport>) -> Self {
        Self(Handle { transport, idempotency_key: None })
    }
}

impl std::fmt::Debug for RequestLogs {
    fn fmt(&self, formatter: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        formatter.write_str("RequestLogs")
    }
}

const SIGNATURE_REQUESTS: &[&str] = &["v1", "signature_requests"];

impl SignatureRequests {
    /// `file` in the params, if set, is a `file_` ID or an https URL.
    pub async fn create<P>(self, params: P) -> Result<types::SignatureRequest, Error>
    where
        P: TryInto<types::SignatureRequestCreate>,
        P::Error: Display,
    {
        let params: types::SignatureRequestCreate = into_params(params)?;
        self.0.send(json_call(Method::POST, SIGNATURE_REQUESTS, &params)?).await
    }

    /// The PDF itself, streamed as multipart (never read whole).
    pub async fn create_with_upload<P>(self, params: P, upload: Upload) -> Result<types::SignatureRequest, Error>
    where
        P: TryInto<types::SignatureRequestCreate>,
        P::Error: Display,
    {
        let params: types::SignatureRequestCreate = into_params(params)?;
        self.0.send(upload_call(SIGNATURE_REQUESTS, &params, &upload)?).await
    }

    pub async fn retrieve(self, id: &str) -> Result<types::SignatureRequest, Error> {
        self.0.send(Call::new(Method::GET, &["v1", "signature_requests", id])).await
    }

    pub fn list(self, params: ListSignatureRequests) -> Paged<types::SignatureRequest> {
        let query = params.to_query();
        Paged::new(self.0.transport, SIGNATURE_REQUESTS, query, params.starting_after)
    }

    pub async fn cancel(self, id: &str) -> Result<types::SignatureRequest, Error> {
        self.0.send(Call::new(Method::POST, &["v1", "signature_requests", id, "cancel"])).await
    }

    /// New `signer_url` and `pdf_url`; the old ones stop working.
    pub async fn issue_signer_link(self, id: &str) -> Result<types::SignatureRequest, Error> {
        self.0.send(Call::new(Method::POST, &["v1", "signature_requests", id, "signer_link"])).await
    }

    pub async fn delete_data(self, id: &str) -> Result<types::SignatureRequest, Error> {
        self.0.send(Call::new(Method::POST, &["v1", "signature_requests", id, "delete_data"])).await
    }

    /// Every custody entry; hashes, the receipt and its addenda for traceability accounts.
    pub async fn custody_timeline(self, id: &str) -> Result<types::CustodyTimeline, Error> {
        self.0.send(Call::new(Method::GET, &["v1", "signature_requests", id, "custody_events"])).await
    }

    pub async fn update_metadata(self, id: &str, metadata: types::Metadata) -> Result<types::SignatureRequest, Error> {
        let params = types::SignatureRequestMetadataUpdate { metadata };
        self.0.send(json_call(Method::POST, &["v1", "signature_requests", id, "metadata"], &params)?).await
    }

    pub async fn extend_original<P>(self, id: &str, params: P) -> Result<types::SignatureRequest, Error>
    where
        P: TryInto<types::OriginalExtend>,
        P::Error: Display,
    {
        let params: types::OriginalExtend = into_params(params)?;
        self.0.send(json_call(Method::POST, &["v1", "signature_requests", id, "extend_original"], &params)?).await
    }

    /// The release waits for confirmation with a fresh sign-in in the dashboard.
    pub async fn release_original<P>(self, id: &str, params: P) -> Result<types::SignatureRequest, Error>
    where
        P: TryInto<types::OriginalRelease>,
        P::Error: Display,
    {
        let params: types::OriginalRelease = into_params(params)?;
        self.0.send(json_call(Method::POST, &["v1", "signature_requests", id, "release_original"], &params)?).await
    }
}

const QUOTES: &[&str] = &["v1", "quotes"];

impl Quotes {
    pub async fn create<P>(self, params: P) -> Result<types::Quote, Error>
    where
        P: TryInto<types::QuoteCreate>,
        P::Error: Display,
    {
        let params: types::QuoteCreate = into_params(params)?;
        self.0.send(json_call(Method::POST, QUOTES, &params)?).await
    }

    /// A quote for the PDF itself (its page count is read by the API).
    pub async fn create_with_upload<P>(self, params: P, upload: Upload) -> Result<types::Quote, Error>
    where
        P: TryInto<types::QuoteCreate>,
        P::Error: Display,
    {
        let params: types::QuoteCreate = into_params(params)?;
        self.0.send(upload_call(QUOTES, &params, &upload)?).await
    }
}

const FILES: &[&str] = &["v1", "files"];

impl Files {
    /// A file fetched once from the https URL in `file`.
    pub async fn create<P>(self, params: P) -> Result<types::File, Error>
    where
        P: TryInto<types::FileCreate>,
        P::Error: Display,
    {
        let params: types::FileCreate = into_params(params)?;
        self.0.send(json_call(Method::POST, FILES, &params)?).await
    }

    /// The PDF itself, streamed as multipart.
    pub async fn create_with_upload(self, params: types::FileCreate, upload: Upload) -> Result<types::File, Error> {
        self.0.send(upload_call(FILES, &params, &upload)?).await
    }

    pub async fn retrieve(self, id: &str) -> Result<types::File, Error> {
        self.0.send(Call::new(Method::GET, &["v1", "files", id])).await
    }
}

const WEBHOOK_ENDPOINTS: &[&str] = &["v1", "webhook_endpoints"];

impl WebhookEndpoints {
    /// The signing secret is in this response only; keep it.
    pub async fn create<P>(self, params: P) -> Result<types::WebhookEndpoint, Error>
    where
        P: TryInto<types::WebhookEndpointCreate>,
        P::Error: Display,
    {
        let params: types::WebhookEndpointCreate = into_params(params)?;
        self.0.send(json_call(Method::POST, WEBHOOK_ENDPOINTS, &params)?).await
    }

    pub async fn retrieve(self, id: &str) -> Result<types::WebhookEndpoint, Error> {
        self.0.send(Call::new(Method::GET, &["v1", "webhook_endpoints", id])).await
    }

    pub fn list(self, params: ListParams) -> Paged<types::WebhookEndpoint> {
        Paged::new(self.0.transport, WEBHOOK_ENDPOINTS, params.to_query(), params.starting_after)
    }

    pub async fn update<P>(self, id: &str, params: P) -> Result<types::WebhookEndpoint, Error>
    where
        P: TryInto<types::WebhookEndpointUpdate>,
        P::Error: Display,
    {
        let params: types::WebhookEndpointUpdate = into_params(params)?;
        self.0.send(json_call(Method::POST, &["v1", "webhook_endpoints", id], &params)?).await
    }

    pub async fn delete(self, id: &str) -> Result<types::WebhookEndpointDeleted, Error> {
        self.0.send(Call::new(Method::DELETE, &["v1", "webhook_endpoints", id])).await
    }
}

const EVENTS: &[&str] = &["v1", "events"];

impl Events {
    /// Oldest first, for 30 days: poll with `starting_after` set to the
    /// last event seen.
    pub fn list(self, params: ListParams) -> Paged<types::Event> {
        Paged::new(self.0.transport, EVENTS, params.to_query(), params.starting_after)
    }

    pub async fn retrieve(self, id: &str) -> Result<types::Event, Error> {
        self.0.send(Call::new(Method::GET, &["v1", "events", id])).await
    }

    pub async fn resend(self, id: &str) -> Result<types::Event, Error> {
        self.0.send(Call::new(Method::POST, &["v1", "events", id, "resend"])).await
    }
}

impl Balances {
    pub async fn retrieve(self) -> Result<types::Balance, Error> {
        self.0.send(Call::new(Method::GET, &["v1", "balance"])).await
    }
}

impl RequestLogs {
    pub fn list(self, params: ListParams) -> Paged<types::RequestLog> {
        Paged::new(self.0.transport, &["v1", "request_logs"], params.to_query(), params.starting_after)
    }
}

/// Test mode only: live keys get 404.
pub struct TestHelpers {
    transport: Arc<Transport>,
}

impl TestHelpers {
    pub(crate) fn new(transport: Arc<Transport>) -> Self {
        Self { transport }
    }

    pub fn signature_requests(&self) -> TestHelperSignatureRequests {
        TestHelperSignatureRequests::new(Arc::clone(&self.transport))
    }
}

impl std::fmt::Debug for TestHelpers {
    fn fmt(&self, formatter: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        formatter.write_str("TestHelpers")
    }
}

impl TestHelperSignatureRequests {
    /// Moves a test request to a later status, firing the events a real
    /// request would.
    pub async fn advance<P>(self, id: &str, params: P) -> Result<types::SignatureRequest, Error>
    where
        P: TryInto<types::SignatureRequestAdvance>,
        P::Error: Display,
    {
        let params: types::SignatureRequestAdvance = into_params(params)?;
        self.0
            .send(json_call(Method::POST, &["v1", "test_helpers", "signature_requests", id, "advance"], &params)?)
            .await
    }
}
