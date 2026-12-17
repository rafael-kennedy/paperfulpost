//! The Rust SDK against the real API app, driven by the repository's
//! src/devtools/devtools-end-to-end.test.ts (plan 0002, Unit 16 addendum:
//! Rust SDK). That test serves the in-process API on a local port and runs
//! this program with:
//!
//! - `PAPERFUL_KEY`, `PAPERFUL_API_URL`: a seeded test key and the API.
//! - `PAPERFUL_PDF`: a synthetic PDF on disk.
//! - `PAPERFUL_RECEIVER_URL`: where the webhook endpoint delivers.
//! - `PAPERFUL_DELIVERIES_URL`: the test's view of what was delivered
//!   there, with the test clock's time.
//!
//! It creates a request from the file (streamed), polls it, advances it,
//! verifies the webhook deliveries, and prints a JSON summary the test
//! checks. Synthetic names only.
use paperful::types::{
    SignatureRequestAdvance, SignatureRequestAdvanceOutcome, SignatureRequestAdvanceStatus, SignatureRequestCreate,
    SignatureRequestCreateSigner, WebhookEndpoint, WebhookEndpointCreate, WebhookEndpointCreateEnabledEventsItem,
    WebhookEndpointUpdate,
};
use paperful::webhooks::{VerifyOptions, sign_webhook, verify_webhook};
use paperful::{
    ApiErrorCode, Error, ListParams, ListSignatureRequests, Paperful, TryStreamExt, Upload, WebhookDelivery, metadata,
};
use serde_json::{Value, json};

fn variable(name: &str) -> String {
    std::env::var(name).unwrap_or_else(|_| panic!("{name} is not set"))
}

#[tokio::main]
async fn main() -> Result<(), Box<dyn std::error::Error>> {
    let pf =
        Paperful::builder(variable("PAPERFUL_KEY")).base_url(variable("PAPERFUL_API_URL")).max_retries(0).build()?;

    let endpoint = pf
        .webhook_endpoints()
        .create(
            WebhookEndpointCreate::builder()
                .url(variable("PAPERFUL_RECEIVER_URL"))
                .enabled_events(vec![WebhookEndpointCreateEnabledEventsItem::All]),
        )
        .await?;
    let secret = endpoint.secret.clone().ok_or("the create response has the secret")?;

    // An empty list of event types is sent as [] and refused, on create
    // and on update; never sent as no field (which would mean every type).
    let refusal = |result: Result<WebhookEndpoint, Error>| match result {
        Err(Error::Api(error)) => json!({ "status": error.status, "code": error.code.as_str(), "param": error.param }),
        other => json!({ "unexpected": format!("{other:?}") }),
    };
    let empty_events = json!({
        "create": refusal(
            pf.webhook_endpoints()
                .create(WebhookEndpointCreate::builder().url(variable("PAPERFUL_RECEIVER_URL")).enabled_events(vec![]))
                .await
        ),
        "update": refusal(
            pf.webhook_endpoints()
                .update(&endpoint.id, WebhookEndpointUpdate::builder().enabled_events(vec![]))
                .await
        ),
    });

    let created = pf
        .signature_requests()
        .create_with_upload(
            SignatureRequestCreate::builder()
                .signer(SignatureRequestCreateSigner::builder().name("Example Holdings Test Co"))
                .metadata(metadata([("ref", "rust-e2e")]))
                .webhook_endpoint(endpoint.id.clone()),
            Upload::from_path(variable("PAPERFUL_PDF")),
        )
        .await?;
    let retrieved = pf.signature_requests().retrieve(&created.id).await?;
    let advanced = pf
        .test_helpers()
        .signature_requests()
        .advance(
            &created.id,
            SignatureRequestAdvance::builder()
                .status(SignatureRequestAdvanceStatus::Completed)
                .outcome(SignatureRequestAdvanceOutcome::Signed),
        )
        .await?;

    // Polling: the event log, oldest first, one event per page.
    let events: Vec<_> =
        pf.events().list(ListParams { limit: Some(1), ..ListParams::default() }).stream().try_collect().await?;
    let listed: Vec<_> = pf
        .signature_requests()
        .list(ListSignatureRequests { limit: Some(1), ..Default::default() })
        .stream()
        .try_collect()
        .await?;
    let missing = match pf.signature_requests().retrieve("sr_doesnotexist").await {
        Err(Error::Api(error)) => {
            json!({ "status": error.status, "code": error.code.as_str(), "known": matches!(error.code, ApiErrorCode::Known(_)) })
        }
        other => json!({ "unexpected": format!("{other:?}") }),
    };

    // The webhook: signed by the API, verified here.
    let received: Value = reqwest::get(variable("PAPERFUL_DELIVERIES_URL")).await?.json().await?;
    let now_seconds = received["now_seconds"].as_i64().ok_or("now_seconds")?;
    let options = VerifyOptions { now_seconds: Some(now_seconds), ..VerifyOptions::default() };
    let mut verified = Vec::new();
    let mut last = json!(null);
    for delivery in received["deliveries"].as_array().ok_or("deliveries")? {
        let headers: Vec<(String, String)> = delivery["headers"]
            .as_object()
            .ok_or("headers")?
            .iter()
            .map(|(name, value)| (name.clone(), value.as_str().unwrap_or_default().to_owned()))
            .collect();
        let body = delivery["body"].as_str().ok_or("body")?;
        let WebhookDelivery::Event(event) =
            pf.webhooks().verify_with(body.as_bytes(), &headers, Some(secret.expose_secret()), options)?
        else {
            return Err("a rich delivery verifies as an event".into());
        };
        let tampered = verify_webhook(format!("{body} ").as_bytes(), &headers, &[secret.expose_secret()], options);
        verified.push(json!({ "type": event.type_, "object_id": event.data.object.as_ref().and_then(|object| object.get("id")).cloned(), "tampered": tampered.err().map(|error| error.reason()) }));
        let id =
            headers.iter().find(|(name, _)| name == "webhook-id").map(|(_, value)| value.clone()).unwrap_or_default();
        let timestamp: i64 = headers
            .iter()
            .find(|(name, _)| name == "webhook-timestamp")
            .and_then(|(_, value)| value.parse().ok())
            .unwrap_or_default();
        last = json!({ "id": id, "timestamp": timestamp, "body": body, "rust_signature": sign_webhook(secret.expose_secret(), &id, timestamp, body.as_bytes())? });
    }

    let summary = json!({
        "endpoint_secret_prefix": secret.expose_secret().get(..6),
        "created": { "id": created.id, "status": created.status.to_string(), "metadata": created.metadata, "currency": created.price.currency.to_string(), "signer_url": created.signer_url.is_some() },
        "retrieved_status": retrieved.status.to_string(),
        "advanced": { "status": advanced.status.to_string(), "outcome": advanced.result.as_ref().map(|result| result.outcome.to_string()) },
        "event_types": events.iter().map(|event| event.type_.clone()).collect::<Vec<_>>(),
        "listed": listed.len(),
        "missing": missing,
        "empty_events": empty_events,
        "verified": verified,
        "last": last,
        "balance": pf.balance().retrieve().await?.object.to_string(),
    });
    println!("{summary}");
    Ok(())
}
