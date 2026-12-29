//! The client against a fake HTTP server (hyper on a local port): what a
//! caller relies on without reading the code. The real API is exercised
//! by the repository's src/devtools end-to-end test, which drives
//! examples/devtools_end_to_end.rs.
use std::collections::VecDeque;
use std::io::Write;
use std::pin::Pin;
use std::sync::atomic::{AtomicUsize, Ordering};
use std::sync::{Arc, Mutex};
use std::task::{Context, Poll};
use std::time::Duration;

use bytes::Bytes;
use http_body_util::{BodyExt, Full};
use hyper::body::Incoming;
use hyper::server::conn::http1;
use hyper::service::service_fn;
use hyper::{Request, Response};
use hyper_util::rt::TokioIo;
use paperfulpost::types::{
    ErrorErrorCode, SignatureRequestCreate, SignatureRequestCreateSigner, SignatureRequestStatus,
    WebhookEndpointCreate, WebhookEndpointCreateEnabledEventsItem, WebhookEndpointUpdate,
};
use paperfulpost::{ApiErrorCode, Error, ListSignatureRequests, Paperful, TryStreamExt, Upload, metadata};
use serde_json::{Value, json};
use tokio::io::{AsyncRead, AsyncReadExt, AsyncWriteExt, ReadBuf};
use tokio::net::{TcpListener, TcpSocket};

#[derive(Debug, Clone)]
struct Seen {
    method: String,
    uri: String,
    headers: hyper::HeaderMap,
    body: Bytes,
}

struct Answer {
    status: u16,
    headers: Vec<(&'static str, &'static str)>,
    body: Value,
}

/// An answer that closes the connection without a response (a network
/// failure, as a reset or a crashed proxy would give).
const DROP: u16 = 0;

fn answer(status: u16, body: Value) -> Answer {
    Answer { status, headers: Vec::new(), body }
}

struct FakeServer {
    base_url: String,
    seen: Arc<Mutex<Vec<Seen>>>,
}

async fn start(answers: Vec<Answer>) -> FakeServer {
    let listener = TcpListener::bind("127.0.0.1:0").await.expect("bind");
    let base_url = format!("http://{}", listener.local_addr().expect("address"));
    let answers = Arc::new(Mutex::new(VecDeque::from(answers)));
    let seen = Arc::new(Mutex::new(Vec::new()));
    let recorded = Arc::clone(&seen);
    tokio::spawn(async move {
        loop {
            let Ok((stream, _)) = listener.accept().await else { return };
            let answers = Arc::clone(&answers);
            let recorded = Arc::clone(&recorded);
            tokio::spawn(async move {
                let service = service_fn(move |request: Request<Incoming>| {
                    let answers = Arc::clone(&answers);
                    let recorded = Arc::clone(&recorded);
                    async move {
                        let (parts, body) = request.into_parts();
                        let body = body.collect().await.map(|collected| collected.to_bytes()).unwrap_or_default();
                        recorded.lock().expect("lock").push(Seen {
                            method: parts.method.to_string(),
                            uri: parts.uri.to_string(),
                            headers: parts.headers,
                            body,
                        });
                        let next = answers.lock().expect("lock").pop_front().unwrap_or_else(|| answer(500, json!({})));
                        if next.status == DROP {
                            return Err(std::io::Error::other("closed without an answer"));
                        }
                        let mut response =
                            Response::builder().status(next.status).header("content-type", "application/json");
                        for (name, value) in next.headers {
                            response = response.header(name, value);
                        }
                        Ok::<_, std::io::Error>(
                            response.body(Full::new(Bytes::from(next.body.to_string()))).expect("response"),
                        )
                    }
                });
                let _ = http1::Builder::new().serve_connection(TokioIo::new(stream), service).await;
            });
        }
    });
    FakeServer { base_url, seen }
}

fn client(server: &FakeServer, waits: &Arc<Mutex<Vec<Duration>>>) -> Paperful {
    let waits = Arc::clone(waits);
    Paperful::builder("pfp_test_example")
        .base_url(&server.base_url)
        .sleep(Arc::new(move |wait| {
            waits.lock().expect("lock").push(wait);
            Box::pin(async {})
        }))
        .build()
        .expect("client")
}

fn request_body(id: &str) -> Value {
    json!({
        "id": id, "object": "signature_request", "livemode": false, "created": "2027-01-15T00:00:00Z", "updated": "2027-01-15T00:00:00Z",
        "status": "awaiting_signer", "status_detail": null, "file": "file_1", "signer": { "name_hmac": null, "address_hmac": null },
        "options": { "branding": "standard", "delivery": "link", "attestation": false, "original": "destroy", "hold_days": null, "scan_retention_days": 365, "keep_envelope_image": false },
        "signature_fields": [], "tracking": { "outbound": null }, "price": { "currency": "usd", "total": 200, "lines": [] }, "result": null,
        "webhook_endpoint": null, "expires_at": "2027-03-15T00:00:00Z", "data_deleted": false, "signer_url": "https://signer.example.test/s/secretlink", "pdf_url": null, "metadata": { "ref": "a" }
    })
}

fn failure(status: u16, code: &str) -> Answer {
    answer(
        status,
        json!({ "error": { "type": "api_error", "code": code, "message": "try again", "param": null, "doc_url": "https://docs.example.test/e", "request_id": "req_1" } }),
    )
}

fn signer() -> paperfulpost::types::builder::SignatureRequestCreate {
    SignatureRequestCreate::builder().signer(Some(
        SignatureRequestCreateSigner::builder().name(Some("Example Signer".parse().unwrap())).try_into().unwrap(),
    ))
}

fn seen(server: &FakeServer) -> Vec<Seen> {
    server.seen.lock().expect("lock").clone()
}

// Breaks when a retry gets a new Idempotency-Key (a double create), when
// Retry-After is not capped, or when auth and version headers go missing.
#[tokio::test]
async fn retries_reuse_one_idempotency_key_and_cap_retry_after() {
    let mut limited = failure(429, "rate_limited");
    limited.headers.push(("retry-after", "120"));
    let server = start(vec![failure(500, "internal_error"), limited, answer(201, request_body("sr_1"))]).await;
    let waits = Arc::new(Mutex::new(Vec::new()));
    let created =
        client(&server, &waits).signature_requests().create(signer().file("file_1".to_owned())).await.expect("created");
    assert_eq!((created.id.as_str(), created.status), ("sr_1", SignatureRequestStatus::AwaitingSigner));
    let requests = seen(&server);
    assert_eq!(requests.len(), 3);
    let keys: Vec<_> =
        requests.iter().map(|request| request.headers.get("idempotency-key").cloned().expect("key")).collect();
    assert!(keys.iter().all(|key| *key == keys[0]));
    assert_eq!(
        requests[0].headers.get("authorization").map(|value| value.as_bytes()),
        Some(&b"Bearer pfp_test_example"[..])
    );
    assert_eq!(requests[0].headers.get("paperful-version").map(|value| value.as_bytes()), Some(&b"2027-01-15"[..]));
    let body: Value = serde_json::from_slice(&requests[0].body).expect("json");
    assert_eq!(body, json!({ "file": "file_1", "signer": { "name": "Example Signer" } }));
    let waits = waits.lock().expect("lock").clone();
    assert_eq!(waits.len(), 2);
    assert!(waits[0] <= Duration::from_millis(625));
    assert_eq!(waits[1], Duration::from_secs(30));
    // A signer link is a credential: Debug output never shows it, nor the key.
    let printed = format!("{created:?} {:?}", client(&server, &Arc::new(Mutex::new(Vec::new()))));
    assert!(!printed.contains("secretlink") && !printed.contains("pfp_test_example"), "{printed}");
}

// Breaks when a refusal is retried or its body is not mapped to the code.
#[tokio::test]
async fn a_refusal_is_not_retried_and_maps_the_error_code() {
    let server = start(vec![answer(400, json!({ "error": { "type": "invalid_request_error", "code": "address_undeliverable", "message": "Check line1.", "param": "signer.address.line1", "doc_url": "d", "request_id": "req_9" } }))]).await;
    let waits = Arc::new(Mutex::new(Vec::new()));
    let Err(Error::Api(error)) = client(&server, &waits).signature_requests().retrieve("sr_1").await else {
        panic!("an API error")
    };
    assert_eq!(
        (error.status, error.code, error.param.as_deref(), error.request_id.as_deref()),
        (400, ApiErrorCode::Known(ErrorErrorCode::AddressUndeliverable), Some("signer.address.line1"), Some("req_9"))
    );
    assert_eq!(seen(&server).len(), 1);
}

// Breaks when an ID can change the route: `.` and `..` dropped by URL
// parsing (an update would become a create, a delete would hit the list),
// or `/`, `?`, `#`, `%` and whitespace read as syntax. Such an ID is
// refused before anything is sent; any other is one encoded segment.
#[tokio::test]
async fn an_id_cannot_change_the_route() {
    let server = start(vec![answer(404, json!({}))]).await;
    let pf = client(&server, &Arc::new(Mutex::new(Vec::new())));
    for id in ["", ".", "..", "sr_1/cancel", "sr_1?x=1", "sr_1#x", "%2E%2E", "sr 1", "sr_1\n"] {
        let update = pf
            .webhook_endpoints()
            .update(id, WebhookEndpointUpdate::builder().url("https://example.test/h".to_owned()))
            .await;
        assert!(matches!(update, Err(Error::InvalidParams(_))), "{id:?}: {update:?}");
        let retrieve = pf.signature_requests().retrieve(id).await;
        assert!(matches!(retrieve, Err(Error::InvalidParams(_))), "{id:?}: {retrieve:?}");
    }
    assert!(seen(&server).is_empty());
    // URL parsing reads a backslash as a slash; encoded, it stays in the ID.
    let _ = pf.signature_requests().retrieve("sr_1\\cancel").await;
    assert_eq!(seen(&server)[0].uri, "/v1/signature_requests/sr_1%5Ccancel");
}

// Breaks when an empty list of event types is sent as no field, which the
// API reads as every event type, instead of `[]`, which it refuses; when
// an unset list is sent at all; or when `All` stops meaning `"*"`.
#[tokio::test]
async fn an_empty_event_list_is_sent_as_an_empty_list_and_the_refusal_surfaces() {
    let refusal = || {
        answer(
            400,
            json!({ "error": { "type": "invalid_request_error", "code": "parameter_invalid", "message": "List at least one event type.", "param": "enabled_events", "doc_url": "d", "request_id": "req_2" } }),
        )
    };
    let server = start(vec![refusal(), refusal(), refusal(), refusal()]).await;
    let pf = client(&server, &Arc::new(Mutex::new(Vec::new())));
    let url = "https://example.test/h".to_owned();
    let created =
        pf.webhook_endpoints().create(WebhookEndpointCreate::builder().url(url.clone()).enabled_events(vec![])).await;
    let updated = pf.webhook_endpoints().update("we_1", WebhookEndpointUpdate::builder().enabled_events(vec![])).await;
    for result in [created.map(|_| ()), updated.map(|_| ())] {
        let Err(Error::Api(error)) = result else { panic!("the API's refusal, got {result:?}") };
        assert_eq!((error.status, error.param.as_deref()), (400, Some("enabled_events")));
    }
    let _ = pf
        .webhook_endpoints()
        .create(
            WebhookEndpointCreate::builder()
                .url(url.clone())
                .enabled_events(vec![WebhookEndpointCreateEnabledEventsItem::All]),
        )
        .await;
    let _ = pf.webhook_endpoints().create(WebhookEndpointCreate::builder().url(url.clone())).await;
    let bodies: Vec<Value> =
        seen(&server).iter().map(|request| serde_json::from_slice(&request.body).expect("json")).collect();
    assert_eq!(
        bodies,
        [
            json!({ "url": url, "enabled_events": [] }),
            json!({ "enabled_events": [] }),
            json!({ "url": url, "enabled_events": ["*"] }),
            json!({ "url": url }),
        ]
    );
}

// Breaks when the handle's own Idempotency-Key is dropped or replaced on a
// retry (the documented recovery after a failed reader upload would then
// create twice), or when a network failure or a key still in use (409
// idempotency_key_in_use) is not retried as the shared policy says.
#[tokio::test]
async fn the_callers_key_is_sent_on_every_attempt_through_a_network_failure_and_a_key_in_use() {
    let server =
        start(vec![answer(DROP, json!({})), failure(409, "idempotency_key_in_use"), answer(201, request_body("sr_1"))])
            .await;
    let waits = Arc::new(Mutex::new(Vec::new()));
    client(&server, &waits)
        .signature_requests()
        .idempotency_key("order-42")
        .create(signer().file("file_1".to_owned()))
        .await
        .expect("created");
    let keys: Vec<_> = seen(&server)
        .iter()
        .map(|request| request.headers.get("idempotency-key").and_then(|key| key.to_str().ok()).map(str::to_owned))
        .collect();
    assert_eq!(keys, [Some("order-42".to_owned()), Some("order-42".to_owned()), Some("order-42".to_owned())]);
    assert_eq!(waits.lock().expect("lock").len(), 2);
}

// Breaks when an upload is not streamed multipart with the fields first,
// when a file on disk is not retried, or when a one-shot reader is.
#[tokio::test]
async fn an_upload_streams_as_multipart_and_is_retried_only_when_it_can_be_reopened() {
    let directory = std::env::temp_dir().join(format!("paperful-rust-{}", std::process::id()));
    std::fs::create_dir_all(&directory).expect("directory");
    let pdf = directory.join("agreement.pdf");
    std::fs::write(&pdf, b"%PDF-1.4 synthetic").expect("write");
    let server = start(vec![failure(502, "internal_error"), answer(201, request_body("sr_1"))]).await;
    let waits = Arc::new(Mutex::new(Vec::new()));
    let params = signer()
        .metadata(metadata([("ref", "a")]))
        .attestation(paperfulpost::types::SignatureRequestCreateAttestation::Boolean(true));
    client(&server, &waits)
        .signature_requests()
        .create_with_upload(params, Upload::from_path(&pdf))
        .await
        .expect("created");
    let requests = seen(&server);
    assert_eq!(requests.len(), 2);
    let content_type =
        requests[1].headers.get("content-type").and_then(|value| value.to_str().ok()).unwrap_or_default().to_owned();
    assert!(content_type.starts_with("multipart/form-data; boundary="), "{content_type}");
    let body = String::from_utf8_lossy(&requests[1].body).into_owned();
    assert!(
        body.contains("name=\"signer[name]\"\r\n\r\nExample Signer")
            && body.contains("name=\"attestation\"\r\n\r\ntrue")
            && body.contains("name=\"metadata[ref]\"\r\n\r\na")
    );
    assert!(
        body.find("name=\"signer[name]\"") < body.find("name=\"file\"; filename=\"agreement.pdf\"")
            && body.contains("%PDF-1.4 synthetic")
    );

    let server = start(vec![failure(503, "internal_error"), answer(201, request_body("sr_1"))]).await;
    let one_shot = Upload::from_reader(&b"%PDF-1.4 one shot"[..]);
    let result = client(&server, &waits).signature_requests().create_with_upload(signer(), one_shot).await;
    assert!(matches!(result, Err(Error::Api(ref error)) if error.status == 503), "{result:?}");
    assert_eq!(seen(&server).len(), 1);

    let refused = client(&server, &waits)
        .signature_requests()
        .create_with_upload(signer().file("file_1".to_owned()), Upload::from_path(&pdf))
        .await;
    assert!(matches!(refused, Err(Error::InvalidParams(_))));
    std::fs::remove_dir_all(&directory).expect("cleanup");
}

// Breaks when pagination stops early, loses the cursor, or sends filters
// in a form the API does not read.
#[tokio::test]
async fn pagination_walks_every_page_and_filters_use_brackets() {
    let page = |ids: &[&str], has_more: bool| {
        answer(
            200,
            json!({ "object": "list", "data": ids.iter().map(|id| request_body(id)).collect::<Vec<_>>(), "has_more": has_more }),
        )
    };
    let server = start(vec![page(&["sr_3", "sr_2"], true), page(&["sr_1"], false)]).await;
    let waits = Arc::new(Mutex::new(Vec::new()));
    let params = ListSignatureRequests {
        limit: Some(2),
        status: Some(SignatureRequestStatus::Completed),
        created_gte: Some("2027-01-01".to_owned()),
        metadata: vec![("ref".to_owned(), "a".to_owned())],
        ..Default::default()
    };
    let items: Vec<_> =
        client(&server, &waits).signature_requests().list(params).stream().try_collect().await.expect("listed");
    assert_eq!(items.iter().map(|item| item.id.as_str()).collect::<Vec<_>>(), ["sr_3", "sr_2", "sr_1"]);
    let requests = seen(&server);
    assert_eq!(
        requests[0].uri,
        "/v1/signature_requests?limit=2&status=completed&created%5Bgte%5D=2027-01-01&metadata%5Bref%5D=a"
    );
    assert!(requests[1].uri.ends_with("&starting_after=sr_2"));
    assert!(requests.iter().all(|request| request.method == "GET" && !request.headers.contains_key("idempotency-key")));
}

// A source that counts the bytes it has handed out.
struct CountingSource {
    remaining: usize,
    produced: Arc<AtomicUsize>,
}

impl AsyncRead for CountingSource {
    fn poll_read(
        mut self: Pin<&mut Self>,
        _context: &mut Context<'_>,
        buffer: &mut ReadBuf<'_>,
    ) -> Poll<std::io::Result<()>> {
        let size = buffer.remaining().min(self.remaining);
        buffer.put_slice(&vec![b'x'; size]);
        self.remaining -= size;
        self.produced.fetch_add(size, Ordering::SeqCst);
        Poll::Ready(Ok(()))
    }
}

const STREAM_TOTAL: usize = 64 * 1024 * 1024;
// What may be in flight between the source and the server's reads when
// nothing buffers the file: the pipe or a chunk, the HTTP client's write
// buffer, and the loopback socket buffers (a 4 MB send buffer at most on
// Linux by default). A body read whole is the full 64 MB ahead.
const IN_FLIGHT_BOUND: usize = 16 * 1024 * 1024;

// A raw HTTP/1.1 server with a small receive buffer that waits before
// reading (so a streaming client stalls on the socket), then records after
// each read how far the source is ahead of what has arrived. Returns that
// widest gap once the chunked body has ended.
async fn receive_slowly(produced: Arc<AtomicUsize>) -> (String, tokio::task::JoinHandle<usize>) {
    let socket = TcpSocket::new_v4().expect("socket");
    socket.set_recv_buffer_size(64 * 1024).expect("receive buffer");
    socket.bind("127.0.0.1:0".parse().expect("address")).expect("bind");
    let base_url = format!("http://{}", socket.local_addr().expect("address"));
    let listener = socket.listen(1).expect("listen");
    let server = tokio::spawn(async move {
        let (mut stream, _) = listener.accept().await.expect("accept");
        tokio::time::sleep(Duration::from_millis(200)).await;
        let (mut received, mut widest, mut seen) = (0_usize, 0_usize, Vec::new());
        let mut buffer = vec![0_u8; 64 * 1024];
        // The body ends at its Content-Length if it has one (a buffered
        // body), else at the chunked terminator.
        let mut end = None;
        loop {
            let read = stream.read(&mut buffer).await.expect("read");
            assert!(read > 0, "the client closed before the body ended");
            received += read;
            widest = widest.max(produced.load(Ordering::SeqCst).saturating_sub(received));
            seen.extend_from_slice(&buffer[..read]);
            if end.is_none()
                && let Some(head) = seen.windows(4).position(|window| window == b"\r\n\r\n")
            {
                let head_text = String::from_utf8_lossy(&seen[..head]).to_ascii_lowercase();
                let length = head_text.lines().find_map(|line| line.strip_prefix("content-length: "));
                let body_start = received - seen.len() + head + 4;
                end = Some(length.map(|length| body_start + length.trim().parse::<usize>().expect("length")));
            }
            seen.drain(..seen.len().saturating_sub(64 * 1024));
            let done = match end {
                Some(Some(end)) => received >= end,
                Some(None) => received > STREAM_TOTAL && seen.ends_with(b"0\r\n\r\n"),
                None => false,
            };
            if done {
                break;
            }
        }
        let body = request_body("sr_1").to_string();
        let response = format!(
            "HTTP/1.1 201 Created\r\ncontent-type: application/json\r\ncontent-length: {}\r\nconnection: close\r\n\r\n{body}",
            body.len()
        );
        stream.write_all(response.as_bytes()).await.expect("respond");
        widest
    });
    (base_url, server)
}

async fn upload_through_slow_server(upload: Upload, produced: Arc<AtomicUsize>) -> usize {
    let (base_url, server) = receive_slowly(Arc::clone(&produced)).await;
    let pf = Paperful::builder("pfp_test_example").base_url(&base_url).max_retries(0).build().expect("client");
    pf.signature_requests().create_with_upload(signer(), upload).await.expect("created");
    assert_eq!(produced.load(Ordering::SeqCst), STREAM_TOTAL);
    server.await.expect("server")
}

// Breaks when anything between the source and the socket buffers the file
// (a reader or a path read whole in `open`, the multipart body or the
// transport collecting the stream before sending): the source would then
// run the whole file ahead of what the server has received.
#[tokio::test]
async fn an_upload_from_a_reader_or_a_path_streams_to_the_socket() {
    let produced = Arc::new(AtomicUsize::new(0));
    let reader = CountingSource { remaining: STREAM_TOTAL, produced: Arc::clone(&produced) };
    let widest = upload_through_slow_server(Upload::from_reader(reader), Arc::clone(&produced)).await;
    assert!(widest <= IN_FLIGHT_BOUND, "a reader upload ran {widest} bytes ahead of the socket");

    // A path: a named pipe, so the test counts what the SDK has read.
    let directory = std::env::temp_dir().join(format!("paperful-rust-fifo-{}", std::process::id()));
    std::fs::create_dir_all(&directory).expect("directory");
    let fifo = directory.join("agreement.pdf");
    let made = std::process::Command::new("mkfifo").arg(&fifo).status().expect("mkfifo");
    assert!(made.success());
    let produced = Arc::new(AtomicUsize::new(0));
    let written = Arc::clone(&produced);
    let path = fifo.clone();
    std::thread::spawn(move || {
        let mut pipe = std::fs::OpenOptions::new().write(true).open(path).expect("open the pipe");
        let chunk = vec![b'x'; 64 * 1024];
        for _ in 0..STREAM_TOTAL / chunk.len() {
            pipe.write_all(&chunk).expect("write");
            written.fetch_add(chunk.len(), Ordering::SeqCst);
        }
    });
    let widest = upload_through_slow_server(Upload::from_path(&fifo), Arc::clone(&produced)).await;
    std::fs::remove_dir_all(&directory).expect("cleanup");
    assert!(widest <= IN_FLIGHT_BOUND, "a path upload ran {widest} bytes ahead of the socket");
}
