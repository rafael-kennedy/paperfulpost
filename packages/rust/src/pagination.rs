//! Auto-pagination (api.md, Pagination): `list(...).stream()` yields every
//! item, following the last ID of each page as `starting_after`;
//! `page()` gives one page as the API returns it.
use std::marker::PhantomData;
use std::sync::Arc;

use futures_util::stream::{self, BoxStream, StreamExt};
use reqwest::Method;
use serde::Deserialize;
use serde::de::DeserializeOwned;

use crate::error::Error;
use crate::transport::{Call, Transport};

#[derive(Debug, Clone, Deserialize)]
pub struct ListPage<T> {
    pub data: Vec<T>,
    pub has_more: bool,
}

/// An item with an ID, which the next page starts after.
pub trait Listed {
    fn list_id(&self) -> &str;
}

pub struct Paged<T> {
    transport: Arc<Transport>,
    path: &'static [&'static str],
    query: Vec<(String, String)>,
    starting_after: Option<String>,
    item: PhantomData<fn() -> T>,
}

impl<T: DeserializeOwned + Listed + Send + 'static> Paged<T> {
    pub(crate) fn new(
        transport: Arc<Transport>,
        path: &'static [&'static str],
        query: Vec<(String, String)>,
        starting_after: Option<String>,
    ) -> Self {
        Self { transport, path, query, starting_after, item: PhantomData }
    }

    /// One page, from the `starting_after` the list was made with.
    pub async fn page(&self) -> Result<ListPage<T>, Error> {
        fetch_page(&self.transport, self.path, &self.query, self.starting_after.as_deref()).await
    }

    /// Every item across every page, fetched a page at a time as the
    /// stream is read. Stops at the first error.
    pub fn stream(self) -> BoxStream<'static, Result<T, Error>> {
        let Self { transport, path, query, starting_after, .. } = self;
        let state = Some(starting_after);
        stream::unfold(state, move |cursor| {
            let transport = Arc::clone(&transport);
            let query = query.clone();
            async move {
                let cursor = cursor?;
                match fetch_page::<T>(&transport, path, &query, cursor.as_deref()).await {
                    Err(error) => Some((vec![Err(error)], None)),
                    Ok(page) => {
                        let next = page.data.last().map(|last| last.list_id().to_owned()).filter(|_| page.has_more);
                        let more = next.is_some();
                        Some((page.data.into_iter().map(Ok).collect(), if more { Some(next) } else { None }))
                    }
                }
            }
        })
        .flat_map(stream::iter)
        .boxed()
    }
}

async fn fetch_page<T: DeserializeOwned>(
    transport: &Transport,
    path: &[&str],
    query: &[(String, String)],
    cursor: Option<&str>,
) -> Result<ListPage<T>, Error> {
    let mut call = Call::new(Method::GET, path);
    call.query = query.iter().filter(|(name, _)| name != "starting_after").cloned().collect();
    if let Some(cursor) = cursor {
        call.query.push(("starting_after".to_owned(), cursor.to_owned()));
    }
    transport.send(call).await
}
