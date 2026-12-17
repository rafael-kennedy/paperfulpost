//! One request path for every call: bearer auth, the dated version
//! header, an Idempotency-Key set on every POST and DELETE and reused
//! across retries (api.md, Idempotency), retries with backoff for network
//! failures, 408, 429, 5xx and a key still in use, and the API's error
//! body as `Error::Api`. A streamed upload that cannot be reopened is sent
//! once. The backoff and Retry-After caps equal the TypeScript and Python
//! SDKs': 0.5 s doubling to 8 s with 25% jitter, Retry-After at most 30 s.
use std::time::Duration;

use reqwest::header::{ACCEPT, AUTHORIZATION, CONTENT_TYPE, HeaderMap, HeaderValue, RETRY_AFTER};
use reqwest::{Method, Url};
use serde::de::DeserializeOwned;
use serde_json::Value;

use crate::client::SleepFn;
use crate::error::{ApiError, ApiErrorCode, ApiErrorType, Error};
use crate::multipart::{FilePart, create_multipart_body};
use crate::secret_text::SecretText;
use crate::upload::Upload;

const RETRY_STATUSES: [u16; 6] = [408, 429, 500, 502, 503, 504];
const RETRY_AFTER_CAP_SECONDS: f64 = 30.0;
const BACKOFF_BASE_MILLISECONDS: f64 = 500.0;
const BACKOFF_CAP_MILLISECONDS: f64 = 8000.0;

pub(crate) struct Transport {
    pub api_key: SecretText,
    pub base_url: Url,
    pub api_version: String,
    pub max_retries: u32,
    pub timeout: Duration,
    pub upload_timeout: Duration,
    pub http: reqwest::Client,
    pub sleep: SleepFn,
}

pub(crate) enum CallBody<'a> {
    Empty,
    Json(Value),
    /// Fields (bracket paths) plus the file, sent as streamed multipart.
    Upload {
        fields: Vec<(String, String)>,
        upload: &'a Upload,
    },
}

pub(crate) struct Call<'a> {
    pub method: Method,
    /// Path segments, each checked by `check_id` and percent-encoded on
    /// its own, so an ID can never change the route.
    pub segments: Vec<&'a str>,
    pub query: Vec<(String, String)>,
    pub body: CallBody<'a>,
    pub idempotency_key: Option<String>,
}

impl<'a> Call<'a> {
    pub fn new(method: Method, segments: &[&'a str]) -> Self {
        Self { method, segments: segments.to_vec(), query: Vec::new(), body: CallBody::Empty, idempotency_key: None }
    }
}

/// The wait before retry `attempt` (0 for the first retry).
pub(crate) fn backoff(attempt: u32, retry_after: Option<&str>) -> Duration {
    if let Some(seconds) = retry_after.and_then(|text| text.trim().parse::<f64>().ok())
        && seconds.is_finite()
        && seconds >= 0.0
    {
        return Duration::from_secs_f64(seconds.min(RETRY_AFTER_CAP_SECONDS));
    }
    let exponent = i32::try_from(attempt.min(16)).unwrap_or(16);
    let base = (BACKOFF_BASE_MILLISECONDS * 2_f64.powi(exponent)).min(BACKOFF_CAP_MILLISECONDS);
    Duration::from_secs_f64(base * jitter() / 1000.0)
}

// 0.75 to 1.25, from a random UUID's bits (the SDK already depends on
// uuid for idempotency keys; jitter needs no stronger source).
fn jitter() -> f64 {
    let bits = uuid::Uuid::new_v4().as_u128() as u64;
    0.75 + (bits >> 11) as f64 / (1_u64 << 53) as f64 * 0.5
}

fn read_text(error: Option<&Value>, key: &str) -> Option<String> {
    error.and_then(|body| body.get(key)).and_then(Value::as_str).map(str::to_owned)
}

fn parse_error(status: u16, header_request_id: Option<String>, body: &[u8]) -> ApiError {
    let Ok(parsed) = serde_json::from_slice::<Value>(body) else {
        return ApiError {
            status,
            type_: ApiErrorType::parse("api_error"),
            code: ApiErrorCode::Other("unparseable_response".to_owned()),
            message: format!("HTTP {status} with a body that is not JSON."),
            param: None,
            doc_url: None,
            request_id: header_request_id,
        };
    };
    let error = parsed.get("error");
    ApiError {
        status,
        type_: ApiErrorType::parse(&read_text(error, "type").unwrap_or_else(|| "api_error".to_owned())),
        code: ApiErrorCode::parse(&read_text(error, "code").unwrap_or_else(|| "unknown_error".to_owned())),
        message: read_text(error, "message").unwrap_or_else(|| format!("HTTP {status}")),
        param: read_text(error, "param"),
        doc_url: read_text(error, "doc_url"),
        request_id: read_text(error, "request_id").or(header_request_id),
    }
}

fn should_retry(error: &ApiError) -> bool {
    RETRY_STATUSES.contains(&error.status)
        || matches!(error.code, ApiErrorCode::Known(crate::types::ErrorErrorCode::IdempotencyKeyInUse))
}

fn header_value(text: &str) -> Result<HeaderValue, Error> {
    HeaderValue::from_str(text)
        .map_err(|_| Error::InvalidParams("a header value has characters HTTP does not allow".to_owned()))
}

enum Attempt {
    Done(bytes::Bytes),
    Retry(Duration),
}

/// An ID the caller passed, as one path segment. Empty, `.` and `..` are
/// refused because URL parsing drops or collapses them (`update("..")`
/// would become a create); `/`, `?`, `#` and `%` because they would be
/// read as path, query, fragment or an escape; whitespace because no ID
/// has it. The same rule as the TypeScript and Python SDKs.
pub(crate) fn check_id(id: &str) -> Result<(), Error> {
    let refused = id.is_empty()
        || id == "."
        || id == ".."
        || id.chars().any(|character| matches!(character, '/' | '?' | '#' | '%') || character.is_whitespace());
    if refused {
        return Err(Error::InvalidParams(
            "an ID is not empty, . or .., and has no /, ?, #, % or whitespace".to_owned(),
        ));
    }
    Ok(())
}

impl Transport {
    fn build_url(&self, call: &Call<'_>) -> Result<Url, Error> {
        for segment in &call.segments {
            check_id(segment)?;
        }
        let mut url = self.base_url.clone();
        url.path_segments_mut()
            .map_err(|()| Error::InvalidParams("the base URL cannot take a path".to_owned()))?
            .pop_if_empty()
            .extend(&call.segments);
        if !call.query.is_empty() {
            url.query_pairs_mut().extend_pairs(&call.query);
        }
        Ok(url)
    }

    async fn build_request(&self, call: &Call<'_>, key: Option<&str>) -> Result<reqwest::Request, Error> {
        let mut headers = HeaderMap::new();
        headers.insert(AUTHORIZATION, header_value(&format!("Bearer {}", self.api_key.expose_secret()))?);
        headers.insert("paperful-version", header_value(&self.api_version)?);
        headers.insert(ACCEPT, HeaderValue::from_static("application/json"));
        if let Some(key) = key {
            headers.insert("idempotency-key", header_value(key)?);
        }
        let builder = self.http.request(call.method.clone(), self.build_url(call)?);
        let builder = match &call.body {
            CallBody::Empty => builder.timeout(self.timeout),
            CallBody::Json(json) => {
                headers.insert(CONTENT_TYPE, HeaderValue::from_static("application/json"));
                builder.body(serde_json::to_vec(json).map_err(Error::Decode)?).timeout(self.timeout)
            }
            CallBody::Upload { fields, upload } => {
                let chunks = upload.open().await.map_err(Error::Upload)?;
                let body = create_multipart_body(
                    fields,
                    FilePart { name: upload.name(), content_type: upload.content_type(), chunks },
                );
                headers.insert(CONTENT_TYPE, header_value(&body.content_type)?);
                builder.body(reqwest::Body::wrap_stream(body.stream)).timeout(self.upload_timeout)
            }
        };
        builder.headers(headers).build().map_err(Error::Connection)
    }

    async fn attempt_once(&self, call: &Call<'_>, key: Option<&str>, attempt: u32) -> Result<Attempt, Error> {
        let replayable = match &call.body {
            CallBody::Upload { upload, .. } => upload.replayable(),
            CallBody::Empty | CallBody::Json(_) => true,
        };
        let can_retry = attempt < self.max_retries && replayable;
        let request = self.build_request(call, key).await?;
        let response = match self.http.execute(request).await {
            Ok(response) => response,
            Err(error) if can_retry && !error.is_builder() => return Ok(Attempt::Retry(backoff(attempt, None))),
            Err(error) => return Err(Error::Connection(error)),
        };
        let status = response.status();
        let retry_after = response.headers().get(RETRY_AFTER).and_then(|value| value.to_str().ok()).map(str::to_owned);
        let request_id = response.headers().get("request-id").and_then(|value| value.to_str().ok()).map(str::to_owned);
        let body = match response.bytes().await {
            Ok(body) => body,
            Err(_) if can_retry => return Ok(Attempt::Retry(backoff(attempt, None))),
            Err(error) => return Err(Error::Connection(error)),
        };
        if status.is_success() {
            return Ok(Attempt::Done(body));
        }
        let error = parse_error(status.as_u16(), request_id, &body);
        if can_retry && should_retry(&error) {
            return Ok(Attempt::Retry(backoff(attempt, retry_after.as_deref())));
        }
        Err(Error::Api(Box::new(error)))
    }

    pub async fn send<T: DeserializeOwned>(&self, call: Call<'_>) -> Result<T, Error> {
        let key = if call.method == Method::GET {
            None
        } else {
            Some(call.idempotency_key.clone().unwrap_or_else(|| uuid::Uuid::new_v4().to_string()))
        };
        let mut attempt = 0;
        loop {
            match self.attempt_once(&call, key.as_deref(), attempt).await? {
                Attempt::Done(body) => return serde_json::from_slice(&body).map_err(Error::Decode),
                Attempt::Retry(wait) => (self.sleep)(wait).await,
            }
            attempt += 1;
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    // Breaks when a cap drifts from the TypeScript and Python SDKs'.
    #[test]
    fn backoff_and_retry_after_are_capped() {
        assert_eq!(backoff(0, Some("120")), Duration::from_secs(30));
        assert_eq!(backoff(0, Some("2")), Duration::from_secs(2));
        for attempt in 0..20 {
            let wait = backoff(attempt, None);
            let base = (500.0 * 2_f64.powi(i32::try_from(attempt).unwrap_or(0))).min(8000.0);
            assert!(
                wait >= Duration::from_secs_f64(base * 0.75 / 1000.0)
                    && wait <= Duration::from_secs_f64(base * 1.25 / 1000.0),
                "{attempt}: {wait:?}"
            );
        }
        assert!(backoff(0, Some("soon")) <= Duration::from_millis(625));
    }
}
