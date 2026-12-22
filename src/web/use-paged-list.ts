// A list from the dashboard API, a page at a time: each page starts after
// the last entry of the one before. An error code from any page is kept
// beside the entries already loaded.
import { useInfiniteQuery } from '@tanstack/react-query';
import { z } from 'zod';
import type { Mode } from '@/accounts/accounts-shared';
import { dashboardAPI, type APICall } from '@/web/api-client';

const PAGE_SIZE = 25;

type Page<T> = { readonly data: T[]; readonly has_more: boolean };

export type ListTarget<T> = {
  readonly mode: Mode;
  // Without the query string.
  readonly path: string;
  readonly filters?: Readonly<Record<string, string>>;
  readonly entry: z.ZodType<T>;
};

export function usePagedList<T extends { readonly id: string }>({ mode, path, filters = {}, entry }: ListTarget<T>) {
  const pageSchema: z.ZodType<Page<T>> = z.object({ data: z.array(entry), has_more: z.boolean() });
  const query = useInfiniteQuery({
    queryKey: ['list', mode, path, filters],
    queryFn: async ({ pageParam }) => {
      const search = new URLSearchParams({ ...filters, limit: String(PAGE_SIZE), ...(pageParam === '' ? {} : { starting_after: pageParam }) });
      return dashboardAPI.get({ mode, path: `${path}?${search.toString()}` }, pageSchema);
    },
    initialPageParam: '',
    getNextPageParam: (last: APICall<Page<T>>) => (last.kind === 'ok' && last.value.has_more ? last.value.data.at(-1)?.id : undefined),
  });
  const pages = query.data?.pages ?? [];
  return {
    loading: query.isPending,
    entries: pages.flatMap((page) => (page.kind === 'ok' ? page.value.data : [])),
    errorCode: pages.flatMap((page) => (page.kind === 'error' ? [page.code] : []))[0] ?? null,
    hasMore: query.hasNextPage,
    loadingMore: query.isFetchingNextPage,
    loadMore: () => void query.fetchNextPage(),
    reload: async () => query.refetch(),
  };
}
