//! The paperfulpost Rust SDK: `Paperful::new(api_key)`.
//!
//! A thin, hand-written async client (tokio and reqwest with rustls) over
//! the API types generated from `openapi.json` ([`types`]): resource
//! methods named as the TypeScript and Python SDKs name them,
//! auto-pagination as a `Stream`, retries with one idempotency key per
//! call, streamed uploads, webhook verification and test helpers. Plan
//! 0002, Unit 16 addendum: Rust SDK.
//!
//! ```no_run
//! use paperful::{Paperful, Upload, metadata, types};
//!
//! # async fn run() -> Result<(), paperful::Error> {
//! let pf = Paperful::new(std::env::var("PAPERFUL_KEY").unwrap_or_default())?;
//! let request = pf
//!     .signature_requests()
//!     .create_with_upload(
//!         types::SignatureRequestCreate::builder()
//!             .signer(types::SignatureRequestCreateSigner::builder().name("Example Holdings Test Co"))
//!             .metadata(metadata([("ref", "agreement-1")])),
//!         Upload::from_path("agreement.pdf"),
//!     )
//!     .await?;
//! println!("{}", request.id);
//! # Ok(())
//! # }
//! ```

mod client;
mod error;
mod multipart;
mod pagination;
mod resources;
mod secret_text;
mod transport;
mod upload;
pub mod webhooks;

/// The API's request and response types, generated from `openapi.json` by
/// typify (`pnpm sdks:generate`). Do not edit `src/generated/api_types.rs`
/// by hand; the SDK drift test fails when it differs from a fresh render.
#[rustfmt::skip]
#[allow(clippy::all, clippy::pedantic, missing_docs, dead_code, unused_imports)]
#[path = "generated/api_types.rs"]
pub mod types;

pub use client::{API_VERSION, DEFAULT_BASE_URL, Paperful, PaperfulBuilder, SleepFn};
pub use error::{ApiError, ApiErrorCode, ApiErrorType, Error};
pub use futures_util::stream::{Stream, StreamExt, TryStreamExt};
pub use pagination::{ListPage, Paged};
pub use resources::{
    Balances, Events, Files, ListParams, ListSignatureRequests, Quotes, RequestLogs, SignatureRequests,
    TestHelperSignatureRequests, TestHelpers, WebhookEndpoints, metadata,
};
pub use secret_text::SecretText;
pub use upload::Upload;
pub use webhooks::{WebhookDelivery, WebhookError};
