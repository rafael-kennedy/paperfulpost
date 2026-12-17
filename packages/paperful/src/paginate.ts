// Auto-pagination (api.md, Pagination): `for await (const request of
// pf.signatureRequests.list())` walks every page, following the last id of
// each as starting_after. page() gives one page, as the API returns it.
export type ListPage<T> = { readonly object: 'list'; readonly data: readonly T[]; readonly has_more: boolean };

export type PagedList<T> = AsyncIterable<T> & { readonly page: () => Promise<ListPage<T>> };

export function createPagedList<T extends { readonly id: string }>(
  fetchPage: (startingAfter: string | undefined) => Promise<ListPage<T>>,
  firstCursor: string | undefined,
): PagedList<T> {
  async function* walk(): AsyncGenerator<T> {
    let cursor = firstCursor;
    for (;;) {
      const page = await fetchPage(cursor);
      yield* page.data;
      const last = page.data.at(-1);
      if (!page.has_more || last === undefined) return;
      cursor = last.id;
    }
  }
  return { [Symbol.asyncIterator]: walk, page: async () => fetchPage(firstCursor) };
}
