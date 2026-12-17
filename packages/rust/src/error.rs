//! The errors the SDK returns. `Error::Api` carries the API's own error
//! body (api.md, Errors) with its `code` and `type` as the generated
//! enums, so a caller matches on a variant rather than a string. A code
//! this SDK version does not know yet is kept as text in `Other`.
use std::fmt;

use crate::types::{ErrorErrorCode, ErrorErrorType};
use crate::webhooks::WebhookError;

#[derive(Debug)]
#[non_exhaustive]
pub enum Error {
    /// The API answered with an error status.
    Api(Box<ApiError>),
    /// No response arrived (network failure or timeout) after every retry.
    Connection(reqwest::Error),
    /// The upload could not be read (a missing file, a reader that failed,
    /// or a one-shot reader already used).
    Upload(std::io::Error),
    /// The parameters could not be built or sent (a builder missing a
    /// required field, a base URL that does not parse).
    InvalidParams(String),
    /// A success response whose body is not the expected JSON.
    Decode(serde_json::Error),
    /// A webhook delivery that did not verify.
    Webhook(WebhookError),
}

/// The API's error body, with the HTTP status.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct ApiError {
    pub status: u16,
    pub type_: ApiErrorType,
    pub code: ApiErrorCode,
    pub message: String,
    pub param: Option<String>,
    pub doc_url: Option<String>,
    pub request_id: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum ApiErrorCode {
    Known(ErrorErrorCode),
    /// A code this SDK version does not list, or `unparseable_response`
    /// when the body was not JSON.
    Other(String),
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum ApiErrorType {
    Known(ErrorErrorType),
    Other(String),
}

impl ApiErrorCode {
    pub(crate) fn parse(text: &str) -> Self {
        text.parse().map_or_else(|_| Self::Other(text.to_owned()), Self::Known)
    }

    pub fn as_str(&self) -> String {
        match self {
            Self::Known(code) => code.to_string(),
            Self::Other(text) => text.clone(),
        }
    }
}

impl ApiErrorType {
    pub(crate) fn parse(text: &str) -> Self {
        text.parse().map_or_else(|_| Self::Other(text.to_owned()), Self::Known)
    }
}

impl fmt::Display for Error {
    fn fmt(&self, formatter: &mut fmt::Formatter<'_>) -> fmt::Result {
        match self {
            Self::Api(error) => write!(
                formatter,
                "the API refused the call: {} ({}, HTTP {})",
                error.message,
                error.code.as_str(),
                error.status
            ),
            Self::Connection(_) => formatter.write_str("no response from the API"),
            Self::Upload(error) => write!(formatter, "the upload could not be read: {error}"),
            Self::InvalidParams(message) => write!(formatter, "invalid parameters: {message}"),
            Self::Decode(error) => write!(formatter, "the API's response is not the expected JSON: {error}"),
            Self::Webhook(error) => error.fmt(formatter),
        }
    }
}

impl std::error::Error for Error {
    fn source(&self) -> Option<&(dyn std::error::Error + 'static)> {
        match self {
            Self::Connection(error) => Some(error),
            Self::Upload(error) => Some(error),
            Self::Decode(error) => Some(error),
            Self::Webhook(error) => Some(error),
            Self::Api(_) | Self::InvalidParams(_) => None,
        }
    }
}

impl From<WebhookError> for Error {
    fn from(error: WebhookError) -> Self {
        Self::Webhook(error)
    }
}
