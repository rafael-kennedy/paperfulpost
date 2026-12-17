//! The PDF itself, sent as streamed multipart (plan 0002, Revision:
//! streaming upload): a path on disk, bytes in memory, or any `AsyncRead`.
//! A path is opened afresh for each attempt and bytes are shared, so both
//! are retried; a reader can be read once, so a call with one is sent once.
use std::path::{Path, PathBuf};
use std::pin::Pin;
use std::sync::Mutex;

use bytes::Bytes;
use futures_util::stream::{self, BoxStream, StreamExt};
use tokio::io::AsyncRead;
use tokio_util::io::ReaderStream;

/// Bytes read per chunk from a file or reader.
pub(crate) const CHUNK_SIZE: usize = 64 * 1024;
const PDF_TYPE: &str = "application/pdf";

type BoxedReader = Pin<Box<dyn AsyncRead + Send>>;

enum Source {
    Path(PathBuf),
    Bytes(Bytes),
    Reader(Mutex<Option<BoxedReader>>),
}

pub struct Upload {
    name: String,
    content_type: String,
    source: Source,
}

pub(crate) type ChunkStream = BoxStream<'static, std::io::Result<Bytes>>;

impl Upload {
    /// A file on disk, read in chunks as the request is sent and reopened
    /// for each retry. Named by its file name.
    pub fn from_path(path: impl AsRef<Path>) -> Self {
        let path = path.as_ref().to_path_buf();
        let name = path.file_name().map_or_else(|| "file.pdf".to_owned(), |name| name.to_string_lossy().into_owned());
        Self { name, content_type: PDF_TYPE.to_owned(), source: Source::Path(path) }
    }

    /// Bytes already in memory, sent as one chunk.
    pub fn from_bytes(bytes: impl Into<Bytes>) -> Self {
        Self { name: "file.pdf".to_owned(), content_type: PDF_TYPE.to_owned(), source: Source::Bytes(bytes.into()) }
    }

    /// A one-shot reader (a socket, a pipe, a decompressor). It is read in
    /// chunks as the request is sent and never retried: on a failure,
    /// call again with a new reader and the same idempotency key.
    pub fn from_reader(reader: impl AsyncRead + Send + 'static) -> Self {
        let reader: BoxedReader = Box::pin(reader);
        Self {
            name: "file.pdf".to_owned(),
            content_type: PDF_TYPE.to_owned(),
            source: Source::Reader(Mutex::new(Some(reader))),
        }
    }

    /// The file name sent in the multipart part.
    #[must_use]
    pub fn with_name(mut self, name: impl Into<String>) -> Self {
        self.name = name.into();
        self
    }

    #[must_use]
    pub fn with_content_type(mut self, content_type: impl Into<String>) -> Self {
        self.content_type = content_type.into();
        self
    }

    pub(crate) fn name(&self) -> &str {
        &self.name
    }

    pub(crate) fn content_type(&self) -> &str {
        &self.content_type
    }

    /// Whether `open` can be called again for a retry.
    pub(crate) fn replayable(&self) -> bool {
        !matches!(self.source, Source::Reader(_))
    }

    /// A fresh stream of the bytes. Nothing is read until it is polled.
    pub(crate) async fn open(&self) -> std::io::Result<ChunkStream> {
        match &self.source {
            Source::Path(path) => {
                let file = tokio::fs::File::open(path).await?;
                Ok(ReaderStream::with_capacity(file, CHUNK_SIZE).boxed())
            }
            Source::Bytes(bytes) => Ok(stream::once(std::future::ready(Ok(bytes.clone()))).boxed()),
            Source::Reader(slot) => {
                let taken = slot.lock().map_err(|_| std::io::Error::other("upload reader lock poisoned"))?.take();
                let reader = taken
                    .ok_or_else(|| std::io::Error::other("a reader upload can be sent once; pass a new reader"))?;
                Ok(ReaderStream::with_capacity(reader, CHUNK_SIZE).boxed())
            }
        }
    }
}

impl std::fmt::Debug for Upload {
    fn fmt(&self, formatter: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        let source = match &self.source {
            Source::Path(path) => format!("path {}", path.display()),
            Source::Bytes(bytes) => format!("{} bytes", bytes.len()),
            Source::Reader(_) => "reader".to_owned(),
        };
        formatter.debug_struct("Upload").field("name", &self.name).field("source", &source).finish()
    }
}
