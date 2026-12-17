//! A streaming multipart/form-data body and the bracket-path fields it
//! carries. Text fields come first, then the file part, read chunk by
//! chunk as the network takes them (the body is a pull-based stream, so a
//! slow server slows the read and memory stays flat). The API reads parts
//! as they arrive, as with the TypeScript and Python SDKs.
use bytes::Bytes;
use futures_util::stream::{self, StreamExt};
use serde_json::Value;

use crate::upload::ChunkStream;

/// Names are bracket paths (`signer[name]`, `metadata[ref]`); arrays are
/// indexed (`signature_fields[0][page]`), which the API turns back into
/// the same nested JSON. Booleans and numbers become text (a whole number
/// without a fraction); null is left out.
pub(crate) fn flatten_fields(value: &Value, prefix: &str, out: &mut Vec<(String, String)>) {
    match value {
        Value::Null => {}
        Value::Bool(flag) => out.push((prefix.to_owned(), flag.to_string())),
        Value::Number(number) => out.push((prefix.to_owned(), format_number(number))),
        Value::String(text) => out.push((prefix.to_owned(), text.clone())),
        Value::Array(entries) => {
            for (index, entry) in entries.iter().enumerate() {
                flatten_fields(entry, &format!("{prefix}[{index}]"), out);
            }
        }
        Value::Object(entries) => {
            for (key, entry) in entries {
                let name = if prefix.is_empty() { key.clone() } else { format!("{prefix}[{key}]") };
                flatten_fields(entry, &name, out);
            }
        }
    }
}

// The generated types hold counts as f64 (the spec says "number"), and
// the API's text form of a count is digits only.
fn format_number(number: &serde_json::Number) -> String {
    match number.as_f64() {
        Some(float) if float.fract() == 0.0 && float.abs() < 9.0e15 => format!("{float:.0}"),
        _ => number.to_string(),
    }
}

fn quote(text: &str) -> String {
    text.replace(['\r', '\n', '"'], "_")
}

pub(crate) struct MultipartBody {
    pub stream: ChunkStream,
    pub content_type: String,
}

pub(crate) struct FilePart<'a> {
    pub name: &'a str,
    pub content_type: &'a str,
    pub chunks: ChunkStream,
}

pub(crate) fn create_multipart_body(fields: &[(String, String)], file: FilePart<'_>) -> MultipartBody {
    let boundary = format!("paperful-{}", uuid::Uuid::new_v4().simple());
    let mut head = String::new();
    for (name, text) in fields {
        head.push_str(&format!(
            "--{boundary}\r\nContent-Disposition: form-data; name=\"{}\"\r\n\r\n{text}\r\n",
            quote(name)
        ));
    }
    head.push_str(&format!(
        "--{boundary}\r\nContent-Disposition: form-data; name=\"file\"; filename=\"{}\"\r\nContent-Type: {}\r\n\r\n",
        quote(file.name),
        quote(file.content_type)
    ));
    let tail = format!("\r\n--{boundary}--\r\n");
    let stream = stream::once(std::future::ready(Ok(Bytes::from(head))))
        .chain(file.chunks)
        .chain(stream::once(std::future::ready(Ok(Bytes::from(tail)))))
        .boxed();
    MultipartBody { stream, content_type: format!("multipart/form-data; boundary={boundary}") }
}

#[cfg(test)]
mod tests {
    use std::pin::Pin;
    use std::sync::Arc;
    use std::sync::atomic::{AtomicUsize, Ordering};
    use std::task::{Context, Poll};

    use futures_util::StreamExt;
    use tokio::io::{AsyncRead, ReadBuf};

    use super::*;
    use crate::upload::{CHUNK_SIZE, Upload};

    // A 100 MB source that counts what it has handed out.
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

    // Breaks when the body reads the file ahead of the network (buffering
    // it whole or prefetching): the source may never be more than two
    // chunks ahead of what the consumer has taken.
    #[tokio::test]
    async fn a_100_mb_upload_is_read_no_more_than_two_chunks_ahead() {
        const TOTAL: usize = 100 * 1024 * 1024;
        let produced = Arc::new(AtomicUsize::new(0));
        let upload = Upload::from_reader(CountingSource { remaining: TOTAL, produced: Arc::clone(&produced) });
        let chunks = upload.open().await.expect("open");
        let fields = vec![("signer[name]".to_owned(), "Example Signer".to_owned())];
        let mut body =
            create_multipart_body(&fields, FilePart { name: "big.pdf", content_type: "application/pdf", chunks })
                .stream;
        let head = body.next().await.expect("head").expect("head bytes");
        assert!(String::from_utf8_lossy(&head).contains("name=\"signer[name]\"\r\n\r\nExample Signer"));
        let (mut consumed, mut widest) = (0_usize, 0_usize);
        while let Some(chunk) = body.next().await {
            let chunk = chunk.expect("chunk");
            if chunk.starts_with(b"\r\n--paperful-") {
                break;
            }
            consumed += chunk.len();
            widest = widest.max(produced.load(Ordering::SeqCst) - consumed);
        }
        assert_eq!(consumed, TOTAL);
        assert!(widest <= 2 * CHUNK_SIZE, "read {widest} bytes ahead");
    }

    #[test]
    fn fields_flatten_to_bracket_paths() {
        let mut out = Vec::new();
        let value = serde_json::json!({ "signer": { "name": "Example Signer" }, "attestation": true, "expires_in_days": 60.0, "signature_fields": [{ "page": 1 }], "file": null });
        flatten_fields(&value, "", &mut out);
        let text: Vec<String> = out.iter().map(|(name, value)| format!("{name}={value}")).collect();
        assert_eq!(
            text,
            ["attestation=true", "expires_in_days=60", "signature_fields[0][page]=1", "signer[name]=Example Signer"]
        );
    }
}
