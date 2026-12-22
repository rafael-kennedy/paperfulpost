//! Standard Webhooks verification (standardwebhooks.com): HMAC-SHA256 over
//! `id.timestamp.body` with the endpoint's `whsec_` secret, compared in
//! constant time against every `v1` signature in the header, with a
//! 300-second tolerance on the timestamp. Several secrets may be given
//! while one is rotated. Tested on the standard's published vector and on
//! a signature made by the TypeScript SDK, so the three SDKs and any
//! Standard Webhooks library agree.
use std::collections::{BTreeMap, HashMap};
use std::fmt;
use std::sync::Arc;
use std::time::{Duration, SystemTime, UNIX_EPOCH};

use base64::Engine;
use base64::engine::{DecodePaddingMode, GeneralPurpose, GeneralPurposeConfig};
use hmac::{Hmac, Mac};
use serde::Deserialize;
use sha2::Sha256;
use subtle::ConstantTimeEq;

use crate::secret_text::SecretText;
use crate::types;

const SECRET_PREFIX: &str = "whsec_";
const DEFAULT_TOLERANCE: Duration = Duration::from_secs(300);
// The standard alphabet; padding optional, as WebCrypto's atob accepts.
const BASE64: GeneralPurpose = GeneralPurpose::new(
    &base64::alphabet::STANDARD,
    GeneralPurposeConfig::new().with_decode_padding_mode(DecodePaddingMode::Indifferent),
);

/// Why a delivery was refused. The same reasons as the TypeScript and
/// Python SDKs' `PaperfulWebhookError`.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum WebhookError {
    MissingHeaders,
    TimestampInvalid,
    TimestampOutsideTolerance,
    SecretInvalid,
    NoMatchingSignature,
    BodyInvalid,
}

impl WebhookError {
    pub fn reason(self) -> &'static str {
        match self {
            Self::MissingHeaders => "missing_headers",
            Self::TimestampInvalid => "timestamp_invalid",
            Self::TimestampOutsideTolerance => "timestamp_outside_tolerance",
            Self::SecretInvalid => "secret_invalid",
            Self::NoMatchingSignature => "no_matching_signature",
            Self::BodyInvalid => "body_invalid",
        }
    }
}

impl fmt::Display for WebhookError {
    fn fmt(&self, formatter: &mut fmt::Formatter<'_>) -> fmt::Result {
        write!(formatter, "Webhook not verified: {}.", self.reason())
    }
}

impl std::error::Error for WebhookError {}

/// The doorbell delivery: the short form, which names the object to fetch
/// (api.md, Three ways to hear about changes).
#[derive(Debug, Clone, PartialEq, Deserialize)]
pub struct DoorbellEvent {
    pub id: String,
    #[serde(rename = "type")]
    pub type_: String,
    pub object_id: String,
    pub created: String,
    #[serde(default)]
    pub metadata: serde_json::Map<String, serde_json::Value>,
}

/// A verified delivery: a rich delivery is the event itself. Unknown
/// fields are ignored, as the API asks of clients, and a body of another
/// shape (a later API version) is kept as JSON rather than refused.
#[derive(Debug, Clone, Deserialize)]
#[serde(untagged)]
pub enum WebhookDelivery {
    Event(Box<types::Event>),
    Doorbell(DoorbellEvent),
    Other(serde_json::Value),
}

/// Where the three `webhook-*` headers come from: an `http::HeaderMap`
/// (axum, hyper, reqwest), a map, or a list of pairs. Names are matched
/// without regard to case.
pub trait WebhookHeaders {
    fn header_text(&self, name: &str) -> Option<String>;
}

impl WebhookHeaders for reqwest::header::HeaderMap {
    fn header_text(&self, name: &str) -> Option<String> {
        let values: Vec<&str> = self.get_all(name).iter().filter_map(|value| value.to_str().ok()).collect();
        if values.is_empty() { None } else { Some(values.join(" ")) }
    }
}

fn find_header<'a, K: AsRef<str> + 'a, V: AsRef<str> + 'a>(
    pairs: impl IntoIterator<Item = (&'a K, &'a V)>,
    name: &str,
) -> Option<String> {
    pairs
        .into_iter()
        .find(|(key, _)| key.as_ref().eq_ignore_ascii_case(name))
        .map(|(_, value)| value.as_ref().to_owned())
}

impl<K: AsRef<str>, V: AsRef<str>> WebhookHeaders for HashMap<K, V> {
    fn header_text(&self, name: &str) -> Option<String> {
        find_header(self.iter(), name)
    }
}

impl<K: AsRef<str>, V: AsRef<str>> WebhookHeaders for BTreeMap<K, V> {
    fn header_text(&self, name: &str) -> Option<String> {
        find_header(self.iter(), name)
    }
}

impl<K: AsRef<str>, V: AsRef<str>> WebhookHeaders for [(K, V)] {
    fn header_text(&self, name: &str) -> Option<String> {
        find_header(self.iter().map(|(key, value)| (key, value)), name)
    }
}

impl<K: AsRef<str>, V: AsRef<str>> WebhookHeaders for Vec<(K, V)> {
    fn header_text(&self, name: &str) -> Option<String> {
        self.as_slice().header_text(name)
    }
}

#[derive(Debug, Clone, Copy)]
pub struct VerifyOptions {
    /// How far the timestamp may be from now, either way. Default 300 s.
    pub tolerance: Duration,
    /// Seconds since the epoch to treat as now; for tests. Default the clock.
    pub now_seconds: Option<i64>,
}

impl Default for VerifyOptions {
    fn default() -> Self {
        Self { tolerance: DEFAULT_TOLERANCE, now_seconds: None }
    }
}

fn mac_for(secret: &str, id: &str, timestamp: &str, body: &[u8]) -> Result<[u8; 32], WebhookError> {
    let encoded = secret.strip_prefix(SECRET_PREFIX).ok_or(WebhookError::SecretInvalid)?;
    let key = BASE64.decode(encoded).map_err(|_| WebhookError::SecretInvalid)?;
    let mut mac = Hmac::<Sha256>::new_from_slice(&key).map_err(|_| WebhookError::SecretInvalid)?;
    mac.update(id.as_bytes());
    mac.update(b".");
    mac.update(timestamp.as_bytes());
    mac.update(b".");
    mac.update(body);
    Ok(mac.finalize().into_bytes().into())
}

/// The `v1,<signature>` header value for a message: what a handler test
/// or a local forwarder signs with.
pub fn sign_webhook(secret: &str, id: &str, timestamp: i64, body: &[u8]) -> Result<String, WebhookError> {
    let mac = mac_for(secret, id, &timestamp.to_string(), body)?;
    Ok(format!("v1,{}", base64::engine::general_purpose::STANDARD.encode(mac)))
}

/// The three headers a delivery carries, for a test of your handler.
pub fn create_webhook_headers(
    secret: &str,
    id: &str,
    timestamp: i64,
    body: &[u8],
) -> Result<Vec<(String, String)>, WebhookError> {
    Ok(vec![
        ("webhook-id".to_owned(), id.to_owned()),
        ("webhook-timestamp".to_owned(), timestamp.to_string()),
        ("webhook-signature".to_owned(), sign_webhook(secret, id, timestamp, body)?),
    ])
}

fn check_timestamp(timestamp: &str, options: VerifyOptions) -> Result<(), WebhookError> {
    if timestamp.is_empty() || timestamp.len() > 12 || !timestamp.bytes().all(|byte| byte.is_ascii_digit()) {
        return Err(WebhookError::TimestampInvalid);
    }
    let sent: i64 = timestamp.parse().map_err(|_| WebhookError::TimestampInvalid)?;
    let now = options.now_seconds.unwrap_or_else(|| {
        SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .map_or(0, |elapsed| i64::try_from(elapsed.as_secs()).unwrap_or(i64::MAX))
    });
    let tolerance = i64::try_from(options.tolerance.as_secs()).unwrap_or(i64::MAX);
    if now.abs_diff(sent) > tolerance.unsigned_abs() {
        return Err(WebhookError::TimestampOutsideTolerance);
    }
    Ok(())
}

/// Checks the signature and the timestamp, then parses the body. `payload`
/// must be the raw body exactly as received, not re-serialized JSON.
/// Every secret is tried against every signature, with no early exit, so
/// timing does not show which one matched.
pub fn verify_webhook<S: AsRef<str>>(
    payload: &[u8],
    headers: &(impl WebhookHeaders + ?Sized),
    secrets: &[S],
    options: VerifyOptions,
) -> Result<WebhookDelivery, WebhookError> {
    let (Some(id), Some(timestamp), Some(signatures)) = (
        headers.header_text("webhook-id"),
        headers.header_text("webhook-timestamp"),
        headers.header_text("webhook-signature"),
    ) else {
        return Err(WebhookError::MissingHeaders);
    };
    check_timestamp(&timestamp, options)?;
    if secrets.is_empty() {
        return Err(WebhookError::SecretInvalid);
    }
    let received: Vec<Vec<u8>> = signatures
        .split(' ')
        .filter_map(|entry| entry.strip_prefix("v1,"))
        .map(|signature| BASE64.decode(signature).unwrap_or_default())
        .collect();
    let mut matched = subtle::Choice::from(0);
    for secret in secrets {
        let expected = mac_for(secret.as_ref(), &id, &timestamp, payload)?;
        for candidate in &received {
            matched |= expected.as_slice().ct_eq(candidate.as_slice());
        }
    }
    if !bool::from(matched) {
        return Err(WebhookError::NoMatchingSignature);
    }
    serde_json::from_slice(payload).map_err(|_| WebhookError::BodyInvalid)
}

/// `pf.webhooks()`: verification with the secrets the client was built with.
pub struct Webhooks {
    secrets: Arc<Vec<SecretText>>,
}

impl Webhooks {
    pub(crate) fn new(secrets: Arc<Vec<SecretText>>) -> Self {
        Self { secrets }
    }

    /// Verifies with the client's `webhook_secret`s; with none, every
    /// delivery is refused (`SecretInvalid`).
    pub fn verify(
        &self,
        payload: &[u8],
        headers: &(impl WebhookHeaders + ?Sized),
    ) -> Result<WebhookDelivery, WebhookError> {
        self.verify_with(payload, headers, None, VerifyOptions::default())
    }

    /// Verifies with `secret` when given (an unset variable, `None`, falls
    /// back to the client's secrets rather than to nothing).
    pub fn verify_with(
        &self,
        payload: &[u8],
        headers: &(impl WebhookHeaders + ?Sized),
        secret: Option<&str>,
        options: VerifyOptions,
    ) -> Result<WebhookDelivery, WebhookError> {
        match secret {
            Some(secret) => verify_webhook(payload, headers, &[secret], options),
            None => {
                let secrets: Vec<&str> = self.secrets.iter().map(SecretText::expose_secret).collect();
                verify_webhook(payload, headers, &secrets, options)
            }
        }
    }
}

impl fmt::Debug for Webhooks {
    fn fmt(&self, formatter: &mut fmt::Formatter<'_>) -> fmt::Result {
        formatter.debug_struct("Webhooks").field("secrets", &self.secrets.len()).finish()
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    // The Standard Webhooks published vector (the same secret, id,
    // timestamp and body every library's tests use).
    const SECRET: &str = "whsec_MfKQ9r8GKYqrTwjUPD8ILPZIo2LaLaSw";
    const MESSAGE_ID: &str = "msg_p5jXN8AQM9LWM0D4loKWxJek";
    const TIMESTAMP: i64 = 1_614_265_330;
    const BODY: &[u8] = br#"{"test": 2432232314}"#;
    const SIGNATURE: &str = "v1,g0hM9SsE+OTPJTGt/tmIKtSyZlE3uFJELVlNIOLJ1OE=";

    fn headers(signature: &str) -> Vec<(&'static str, String)> {
        vec![
            ("webhook-id", MESSAGE_ID.to_owned()),
            ("Webhook-Timestamp", TIMESTAMP.to_string()),
            ("webhook-signature", signature.to_owned()),
        ]
    }

    fn at(now: i64) -> VerifyOptions {
        VerifyOptions { now_seconds: Some(now), ..VerifyOptions::default() }
    }

    fn reason(payload: &[u8], headers: &[(&str, String)], secrets: &[&str], now: i64) -> WebhookError {
        verify_webhook(payload, headers, secrets, at(now)).expect_err("should be refused")
    }

    #[test]
    fn signs_the_standard_vector_and_verifies_it() {
        assert_eq!(sign_webhook(SECRET, MESSAGE_ID, TIMESTAMP, BODY).as_deref(), Ok(SIGNATURE));
        let delivery =
            verify_webhook(BODY, headers(SIGNATURE).as_slice(), &[SECRET], at(TIMESTAMP + 10)).expect("verified");
        assert!(
            matches!(delivery, WebhookDelivery::Other(body) if body == serde_json::json!({ "test": 2_432_232_314_u64 }))
        );
        assert_eq!(
            reason(
                b"not json",
                &create_webhook_headers(SECRET, MESSAGE_ID, TIMESTAMP, b"not json")
                    .expect("signed")
                    .iter()
                    .map(|(name, value)| (name.as_str(), value.clone()))
                    .collect::<Vec<_>>(),
                &[SECRET],
                TIMESTAMP
            ),
            WebhookError::BodyInvalid
        );
    }

    #[test]
    fn one_changed_byte_is_refused() {
        let now = TIMESTAMP + 10;
        assert_eq!(
            reason(br#"{"test": 2432232315}"#, &headers(SIGNATURE), &[SECRET], now),
            WebhookError::NoMatchingSignature
        );
        assert_eq!(
            reason(BODY, &headers(&SIGNATURE.replace("g0hM", "g0hN")), &[SECRET], now),
            WebhookError::NoMatchingSignature
        );
        let mut other_id = headers(SIGNATURE);
        other_id[0].1 = "msg_other".to_owned();
        assert_eq!(reason(BODY, &other_id, &[SECRET], now), WebhookError::NoMatchingSignature);
    }

    #[test]
    fn timestamps_headers_and_secrets_are_checked() {
        assert_eq!(
            reason(BODY, &headers(SIGNATURE), &[SECRET], TIMESTAMP + 301),
            WebhookError::TimestampOutsideTolerance
        );
        assert_eq!(
            reason(BODY, &headers(SIGNATURE), &[SECRET], TIMESTAMP - 301),
            WebhookError::TimestampOutsideTolerance
        );
        let mut soon = headers(SIGNATURE);
        soon[1].1 = "soon".to_owned();
        assert_eq!(reason(BODY, &soon, &[SECRET], TIMESTAMP), WebhookError::TimestampInvalid);
        assert_eq!(reason(BODY, &headers(SIGNATURE)[..1], &[SECRET], TIMESTAMP), WebhookError::MissingHeaders);
        assert_eq!(reason(BODY, &headers(SIGNATURE), &["not-a-secret"], TIMESTAMP), WebhookError::SecretInvalid);
        assert_eq!(reason(BODY, &headers(SIGNATURE), &[], TIMESTAMP), WebhookError::SecretInvalid);
    }

    // A rich event signed by the TypeScript SDK's signWebhook with a local
    // secret in the format `paperfulpost listen` prints (whsec_local plus 31
    // base64 characters), sent with a second signature and verified while
    // the secret is rotated.
    const LOCAL_SECRET: &str = "whsec_localAbCdEfGhIjKlMnOpQrStUvWxYz01234";
    const TS_BODY: &[u8] = br#"{"id":"evt_1","object":"event","type":"signature_request.completed","livemode":false,"created":"2027-01-15T00:00:00.000Z","api_version":"2027-01-15","data":{"object":{"id":"sr_1"}}}"#;
    const TS_SIGNATURE: &str = "v1,+z7jUiIS1XgOrlHsbMZQyWm9E6101BGn41kT0oyRYKA=";

    #[test]
    fn verifies_a_typescript_signature_with_a_local_secret_and_rotated_secrets() {
        let timestamp = 1_800_000_000;
        assert_eq!(sign_webhook(LOCAL_SECRET, "evt_1", timestamp, TS_BODY).as_deref(), Ok(TS_SIGNATURE));
        let sent = vec![
            ("webhook-id", "evt_1".to_owned()),
            ("webhook-timestamp", timestamp.to_string()),
            ("webhook-signature", format!("v1,AAAA {TS_SIGNATURE} v2,ignored")),
        ];
        let delivery = verify_webhook(
            TS_BODY,
            sent.as_slice(),
            &["whsec_bm90LXRoZS1jdXJyZW50LXNlY3JldA==", LOCAL_SECRET],
            at(timestamp + 299),
        )
        .expect("verified");
        let WebhookDelivery::Event(event) = delivery else { panic!("a rich delivery is an event") };
        assert_eq!((event.type_.as_str(), event.id.as_str()), ("signature_request.completed", "evt_1"));
        let doorbell = br#"{"id":"evt_2","type":"signature_request.updated","object_id":"sr_1","created":"2027-01-15T00:00:00.000Z","metadata":{}}"#;
        let made = create_webhook_headers(LOCAL_SECRET, "evt_2", timestamp, doorbell).expect("signed");
        assert!(matches!(
            verify_webhook(doorbell, made.as_slice(), &[LOCAL_SECRET], at(timestamp)),
            Ok(WebhookDelivery::Doorbell(_))
        ));
    }
}
