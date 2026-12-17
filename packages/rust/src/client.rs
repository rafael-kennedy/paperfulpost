//! `Paperful`: the client, built from an API key. Cheap to clone (the
//! transport is shared); every resource handle holds a clone.
use std::fmt;
use std::future::Future;
use std::pin::Pin;
use std::sync::Arc;
use std::time::Duration;

use reqwest::Url;

use crate::error::Error;
use crate::resources::{
    Balances, Events, Files, Quotes, RequestLogs, SignatureRequests, TestHelpers, WebhookEndpoints,
};
use crate::secret_text::SecretText;
use crate::transport::Transport;
use crate::webhooks::Webhooks;

pub const API_VERSION: &str = "2027-01-15";
pub const DEFAULT_BASE_URL: &str = "https://api.paperfulpost.com";

/// Waits between retries. The default is `tokio::time::sleep`; a test can
/// record the waits instead.
pub type SleepFn = Arc<dyn Fn(Duration) -> Pin<Box<dyn Future<Output = ()> + Send>> + Send + Sync>;

#[derive(Clone)]
pub struct Paperful {
    pub(crate) transport: Arc<Transport>,
    webhook_secrets: Arc<Vec<SecretText>>,
}

pub struct PaperfulBuilder {
    api_key: SecretText,
    base_url: String,
    api_version: String,
    max_retries: u32,
    timeout: Duration,
    upload_timeout: Duration,
    webhook_secrets: Vec<SecretText>,
    http: Option<reqwest::Client>,
    sleep: Option<SleepFn>,
}

impl Paperful {
    /// A client with the defaults: the production API, 2 retries, 60 s per
    /// call and 10 min per upload.
    pub fn new(api_key: impl Into<String>) -> Result<Self, Error> {
        Self::builder(api_key).build()
    }

    pub fn builder(api_key: impl Into<String>) -> PaperfulBuilder {
        PaperfulBuilder {
            api_key: SecretText::new(api_key),
            base_url: DEFAULT_BASE_URL.to_owned(),
            api_version: API_VERSION.to_owned(),
            max_retries: 2,
            timeout: Duration::from_secs(60),
            upload_timeout: Duration::from_secs(600),
            webhook_secrets: Vec::new(),
            http: None,
            sleep: None,
        }
    }

    pub fn signature_requests(&self) -> SignatureRequests {
        SignatureRequests::new(Arc::clone(&self.transport))
    }

    pub fn quotes(&self) -> Quotes {
        Quotes::new(Arc::clone(&self.transport))
    }

    pub fn files(&self) -> Files {
        Files::new(Arc::clone(&self.transport))
    }

    pub fn webhook_endpoints(&self) -> WebhookEndpoints {
        WebhookEndpoints::new(Arc::clone(&self.transport))
    }

    pub fn events(&self) -> Events {
        Events::new(Arc::clone(&self.transport))
    }

    pub fn balance(&self) -> Balances {
        Balances::new(Arc::clone(&self.transport))
    }

    pub fn request_logs(&self) -> RequestLogs {
        RequestLogs::new(Arc::clone(&self.transport))
    }

    /// Test mode only: live keys get 404.
    pub fn test_helpers(&self) -> TestHelpers {
        TestHelpers::new(Arc::clone(&self.transport))
    }

    /// Verification with the client's webhook secrets.
    pub fn webhooks(&self) -> Webhooks {
        Webhooks::new(Arc::clone(&self.webhook_secrets))
    }
}

impl fmt::Debug for Paperful {
    fn fmt(&self, formatter: &mut fmt::Formatter<'_>) -> fmt::Result {
        formatter
            .debug_struct("Paperful")
            .field("api_key", &self.transport.api_key)
            .field("base_url", &self.transport.base_url.as_str())
            .field("api_version", &self.transport.api_version)
            .field("max_retries", &self.transport.max_retries)
            .field("webhook_secrets", &self.webhook_secrets.len())
            .finish_non_exhaustive()
    }
}

impl PaperfulBuilder {
    /// Another API base, such as `http://localhost:8787` for the local stack.
    #[must_use]
    pub fn base_url(mut self, base_url: impl Into<String>) -> Self {
        self.base_url = base_url.into();
        self
    }

    #[must_use]
    pub fn api_version(mut self, api_version: impl Into<String>) -> Self {
        self.api_version = api_version.into();
        self
    }

    /// Retries after the first attempt. Default 2.
    #[must_use]
    pub fn max_retries(mut self, max_retries: u32) -> Self {
        self.max_retries = max_retries;
        self
    }

    #[must_use]
    pub fn timeout(mut self, timeout: Duration) -> Self {
        self.timeout = timeout;
        self
    }

    #[must_use]
    pub fn upload_timeout(mut self, upload_timeout: Duration) -> Self {
        self.upload_timeout = upload_timeout;
        self
    }

    /// The signing secret of a webhook endpoint, for `webhooks().verify`.
    /// Call again to add another while a secret is being rotated.
    #[must_use]
    pub fn webhook_secret(mut self, secret: impl Into<String>) -> Self {
        self.webhook_secrets.push(SecretText::new(secret));
        self
    }

    /// Your own reqwest client (proxies, extra roots).
    #[must_use]
    pub fn http_client(mut self, http: reqwest::Client) -> Self {
        self.http = Some(http);
        self
    }

    #[must_use]
    pub fn sleep(mut self, sleep: SleepFn) -> Self {
        self.sleep = Some(sleep);
        self
    }

    pub fn build(self) -> Result<Paperful, Error> {
        let base_url =
            Url::parse(&self.base_url).map_err(|error| Error::InvalidParams(format!("base URL: {error}")))?;
        if !matches!(base_url.scheme(), "https" | "http") {
            return Err(Error::InvalidParams("base URL must be http or https".to_owned()));
        }
        let http = match self.http {
            Some(http) => http,
            None => reqwest::Client::builder().build().map_err(Error::Connection)?,
        };
        let sleep = self.sleep.unwrap_or_else(|| Arc::new(|wait| Box::pin(tokio::time::sleep(wait))));
        let transport = Transport {
            api_key: self.api_key,
            base_url,
            api_version: self.api_version,
            max_retries: self.max_retries,
            timeout: self.timeout,
            upload_timeout: self.upload_timeout,
            http,
            sleep,
        };
        Ok(Paperful { transport: Arc::new(transport), webhook_secrets: Arc::new(self.webhook_secrets) })
    }
}

impl fmt::Debug for PaperfulBuilder {
    fn fmt(&self, formatter: &mut fmt::Formatter<'_>) -> fmt::Result {
        formatter
            .debug_struct("PaperfulBuilder")
            .field("api_key", &self.api_key)
            .field("base_url", &self.base_url)
            .finish_non_exhaustive()
    }
}
