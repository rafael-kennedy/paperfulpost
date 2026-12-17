"""Auto-pagination: iterate a PagedList to walk every page, following the
last id of each as starting_after. page() gives one page as the API
returns it."""

from __future__ import annotations

from collections.abc import Callable, Iterator
from typing import Any, Generic, TypeVar

T = TypeVar("T")


class PagedList(Generic[T]):
    def __init__(
        self,
        fetch_page: Callable[[str | None], dict[str, Any]],
        parse: Callable[[dict[str, Any]], T],
        starting_after: str | None = None,
    ) -> None:
        self._fetch_page = fetch_page
        self._parse = parse
        self._starting_after = starting_after

    def page(self) -> tuple[list[T], bool]:
        """One page: its items and whether more follow."""
        body = self._fetch_page(self._starting_after)
        return [self._parse(item) for item in body["data"]], bool(body["has_more"])

    def __iter__(self) -> Iterator[T]:
        cursor = self._starting_after
        while True:
            body = self._fetch_page(cursor)
            yield from (self._parse(item) for item in body["data"])
            if not body["has_more"] or not body["data"]:
                return
            cursor = body["data"][-1]["id"]
